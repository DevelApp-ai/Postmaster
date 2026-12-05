using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using Microsoft.EntityFrameworkCore;
using System.Text;
using Postmaster.Api;
using Postmaster.Api.Services;
using Yarp.ReverseProxy.Configuration;
using Yarp.ReverseProxy.Transforms;

var builder = WebApplication.CreateBuilder(args);

// Add services to the container
builder.Services.AddControllers();
builder.Services.AddSignalR();

// Realtime fan-out (M10, TDS v2.0 §4.4): pushes routed messages out to
// connected SignalR clients over the MessageHub hub context; the /rt service
// endpoints below drive it.
builder.Services.AddSingleton<IRealtimeNotifier, SignalRRealtimeNotifier>();

// Add CORS
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowFrontend", policy =>
    {
        policy.WithOrigins("http://localhost:8080", "https://localhost:8080", "http://localhost:3000")
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials();
    });
});

// Add JWT Authentication
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        // Zitadel JWT validation (M10, TDS v2.0 §4.4): with Jwt:Authority set,
        // tokens are validated against the Zitadel instance (OIDC discovery +
        // JWKS, RS256/ES256) using the configured audience - the production
        // topology. Without Jwt:Authority the original development
        // symmetric-key path below is kept unchanged.
        var authority = builder.Configuration["Jwt:Authority"];
        if (!string.IsNullOrEmpty(authority))
        {
            options.Authority = authority;

            // The production Zitadel instance is HTTPS, where the middleware's
            // secure RequireHttpsMetadata default applies. Integration tests
            // run a fake authority on a plain-HTTP loopback socket and opt
            // out with Jwt:RequireHttpsMetadata=false.
            options.RequireHttpsMetadata = !string.Equals(
                builder.Configuration["Jwt:RequireHttpsMetadata"],
                "false",
                StringComparison.OrdinalIgnoreCase);
            options.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidateAudience = true,
                ValidAudience = builder.Configuration["Jwt:Audience"],
                ValidateLifetime = true,
                ValidateIssuerSigningKey = true,
                NameClaimType = "preferred_username"
            };
        }
        else
        {
            options.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidateAudience = true,
                ValidateLifetime = true,
                ValidateIssuerSigningKey = true,
                ValidIssuer = builder.Configuration["Jwt:Issuer"],
                ValidAudience = builder.Configuration["Jwt:Audience"],
                IssuerSigningKey = new SymmetricSecurityKey(
                    Encoding.UTF8.GetBytes(builder.Configuration["Jwt:Key"] ?? "default-secret-key-for-development-only"))
            };
        }

        // Configure SignalR to use JWT tokens
        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                var accessToken = context.Request.Query["access_token"];
                var path = context.HttpContext.Request.Path;
                if (!string.IsNullOrEmpty(accessToken) && path.StartsWithSegments("/hub"))
                {
                    context.Token = accessToken;
                }
                return Task.CompletedTask;
            }
        };
    });

// Named authorization policy for the reverse-proxy routes (M10): the proxy
// surface is authenticated-user only; ERP.Host still enforces the
// per-plugin Plugin-{module} policies on the forwarded request.
builder.Services.AddAuthorization(options =>
{
    options.AddPolicy("RequireAuthenticatedUser", policy => policy.RequireAuthenticatedUser());
});

// Register custom services
// Message storage (M10, TDS v2.0 §4.4): MessageStore:Provider=postgres selects
// the org-standard PostgreSQL store (connection via DefaultConnection, which
// OpenBao may rewrite at runtime like ERP.Host); the original disk store
// remains the development default.
if (string.Equals(builder.Configuration["MessageStore:Provider"], "postgres", StringComparison.OrdinalIgnoreCase))
{
    builder.Services.AddDbContext<PostmasterDbContext>((provider, options) =>
    {
        var configuration = provider.GetRequiredService<IConfiguration>();
        var connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? "Host=localhost;Port=5432;Database=postmaster;Username=postgres;Password=postgres";
        options.UseNpgsql(connectionString);
    });
    builder.Services.AddScoped<IMessageStore, PostgresMessageStore>();
}
else
{
    builder.Services.AddSingleton<IMessageStore, DiskMessageStore>(sp => 
        new DiskMessageStore(builder.Configuration.GetConnectionString("MessageStorePath") ?? "./messages"));
}
builder.Services.AddSingleton<IMessageHandler, RuntimeMessageHandler>();
// Messaging permission layer (M10, TDS v2.0 §4.4): the permission handler
// validates tokens from configuration - Jwt:Authority (Zitadel via OIDC
// discovery + JWKS, returning "sub" as the user identifier) or the
// development symmetric key - mirroring the bearer middleware above.
builder.Services.AddSingleton<IPermissionHandler, JwtPermissionHandler>(sp =>
    new JwtPermissionHandler(sp.GetRequiredService<IConfiguration>()));

// Learn more about configuring Swagger/OpenAPI at https://aka.ms/aspnetcore/swashbuckle
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

// ErpLight BFF reverse proxy (M10, TDS v2.0 §4.4): routes and clusters come
// from the ReverseProxy configuration section - /api/{**catch-all} passes
// through to ERP.Host plugin endpoints, and /schemas/{module}.json is
// rewritten to the host's /api/{module}/schema endpoint (schema gateway).
// The caller's Authorization header is forwarded untouched (ERP.Host
// re-validates and enforces the per-plugin policies); the validated identity
// is injected upstream as X-User-Id / X-User-Name headers after stripping
// any inbound copies, so upstream identity headers are always
// gateway-controlled.
builder.Services.AddReverseProxy()
    .LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"))
    .AddTransforms(transformsContext =>
    {
        transformsContext.AddRequestTransform(requestContext =>
        {
            var user = requestContext.HttpContext.User;
            if (user.Identity?.IsAuthenticated == true)
            {
                // "sub" is checked both raw and as the mapped
                // ClaimTypes.NameIdentifier because inbound claim mapping is
                // enabled by default; Zitadel tokens carry "sub" and
                // "preferred_username".
                var userId = user.FindFirst("sub")?.Value
                    ?? user.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
                    ?? user.Identity.Name;
                var userName = user.FindFirst("preferred_username")?.Value
                    ?? user.FindFirst("name")?.Value
                    ?? user.Identity.Name;
                requestContext.ProxyRequest.Headers.Remove("X-User-Id");
                requestContext.ProxyRequest.Headers.Remove("X-User-Name");
                if (!string.IsNullOrEmpty(userId))
                {
                    requestContext.ProxyRequest.Headers.TryAddWithoutValidation("X-User-Id", userId);
                }
                if (!string.IsNullOrEmpty(userName))
                {
                    requestContext.ProxyRequest.Headers.TryAddWithoutValidation("X-User-Name", userName);
                }
            }
            return ValueTask.CompletedTask;
        });
    });

var app = builder.Build();

// Create the postmaster schema and messages table on first start
// (EnsureCreated is the interim, mirroring ERP.Host until migrations land).
if (string.Equals(app.Configuration["MessageStore:Provider"], "postgres", StringComparison.OrdinalIgnoreCase))
{
    using (var scope = app.Services.CreateScope())
    {
        scope.ServiceProvider.GetRequiredService<PostmasterDbContext>().Database.EnsureCreated();
    }
}

// Configure the HTTP request pipeline
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseHttpsRedirection();
app.UseCors("AllowFrontend");
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();
app.MapHub<MessageHub>("/hub");

// BFF surface (M10): ERP.Host plugin endpoints + schema gateway.
app.MapReverseProxy();

// Realtime fan-out surface (M10, TDS v2.0 §4.4): authenticated services
// (ERP.Host) push notifications through Postmaster to connected SignalR
// clients. User and group notifications are persisted first via the
// service-to-user / service-to-group routing, so offline users receive
// them on their next hub connect; broadcasts are ephemeral.
app.MapPost("/rt/notify/user/{userId}", async (
    string userId,
    Message message,
    IMessageHandler messageHandler,
    IRealtimeNotifier notifier,
    System.Security.Claims.ClaimsPrincipal caller) =>
{
    message.SenderId = caller.FindFirst("sub")?.Value
        ?? caller.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
        ?? caller.Identity?.Name
        ?? "service";
    message.SenderType = SenderType.Service;
    message.RecipientId = userId;
    message.RecipientType = RecipientType.User;

    await messageHandler.HandleOutgoingMessageAsync(message);
    await notifier.NotifyUserAsync(userId, message);
    return Results.Accepted($"/rt/notify/user/{userId}", message.Id);
}).RequireAuthorization("RequireAuthenticatedUser");

app.MapPost("/rt/notify/group/{groupName}", async (
    string groupName,
    Message message,
    IMessageHandler messageHandler,
    IRealtimeNotifier notifier,
    System.Security.Claims.ClaimsPrincipal caller) =>
{
    message.SenderId = caller.FindFirst("sub")?.Value
        ?? caller.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
        ?? caller.Identity?.Name
        ?? "service";
    message.SenderType = SenderType.Service;
    message.RecipientId = groupName;
    message.RecipientType = RecipientType.Group;

    await messageHandler.HandleOutgoingMessageAsync(message);
    await notifier.NotifyGroupAsync(groupName, message);
    return Results.Accepted($"/rt/notify/group/{groupName}", message.Id);
}).RequireAuthorization("RequireAuthenticatedUser");

app.MapPost("/rt/broadcast", async (
    Message message,
    IRealtimeNotifier notifier,
    System.Security.Claims.ClaimsPrincipal caller) =>
{
    message.SenderId = caller.FindFirst("sub")?.Value
        ?? caller.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
        ?? caller.Identity?.Name
        ?? "service";
    message.SenderType = SenderType.Service;

    await notifier.BroadcastAsync(message);
    return Results.Accepted("/rt/broadcast", message.Id);
}).RequireAuthorization("RequireAuthenticatedUser");

app.MapGet("/rt/health", () =>
{
    // Realtime health (M10, TDS v2.0 §4.4): reports the live hub connection
    // count alongside the overall status for monitoring dashboards
    return Results.Json(new { status = "ok", connectedUsers = MessageHub.ConnectedUserCount });
}).RequireAuthorization("RequireAuthenticatedUser");

app.Run();

/// <summary>
/// Exposes the top-level Program class for WebApplicationFactory in tests.
/// </summary>
public partial class Program { }
