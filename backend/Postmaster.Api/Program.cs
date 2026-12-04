using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using Microsoft.EntityFrameworkCore;
using System.Text;
using Postmaster.Api;

var builder = WebApplication.CreateBuilder(args);

// Add services to the container
builder.Services.AddControllers();
builder.Services.AddSignalR();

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
builder.Services.AddSingleton<IPermissionHandler, JwtPermissionHandler>(sp => 
    new JwtPermissionHandler(builder.Configuration["Jwt:Key"] ?? "default-secret-key-for-development-only"));

// Learn more about configuring Swagger/OpenAPI at https://aka.ms/aspnetcore/swashbuckle
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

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

app.Run();

