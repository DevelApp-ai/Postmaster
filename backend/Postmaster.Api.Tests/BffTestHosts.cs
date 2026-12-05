using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;

namespace Postmaster.Api.Tests;

/// <summary>
/// Test doubles for the M10 BFF surface (TDS v2.0 §4.4): a fake ERP.Host
/// listening on a real local Kestrel socket (so YARP performs genuine HTTP
/// forwarding against it), a fake Zitadel OIDC authority serving discovery +
/// JWKS documents, and helpers for development symmetric tokens.
/// </summary>
internal static class TestTokenFactory
{
    public const string DevKey = "test-super-secret-key-for-bff-tests-at-least-32-chars";
    public const string DevIssuer = "PostmasterApi";
    public const string DevAudience = "PostmasterClient";

    public static string CreateDevToken(string subject = "alice", string userName = "alice")
    {
        // Arrange
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(DevKey));
        var credentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var claims = new[]
        {
            new Claim("sub", subject),
            new Claim("preferred_username", userName)
        };

        // Act
        var token = new JwtSecurityToken(
            issuer: DevIssuer,
            audience: DevAudience,
            claims: claims,
            expires: DateTime.UtcNow.AddHours(1),
            signingCredentials: credentials);
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}

/// <summary>
/// Minimal stand-in for ERP.Host on a real loopback Kestrel socket: the
/// plugin schema endpoint, and a catch-all echo endpoint that records the
/// rewritten path and the forwarded headers/body so tests can assert on the
/// proxy behavior.
/// </summary>
internal sealed class FakeErpHost : IAsyncDisposable
{
    private readonly WebApplication _app;

    private FakeErpHost(WebApplication app)
    {
        _app = app;
    }

    public string BaseUrl { get; private set; } = string.Empty;

    public List<string> SeenPaths { get; } = new();

    public Dictionary<string, string?> LastEcho { get; private set; } = new();

    public static async Task<FakeErpHost> StartAsync()
    {
        // Arrange
        var port = GetFreeLoopbackPort();
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls($"http://127.0.0.1:{port}");

        var app = builder.Build();
        var host = new FakeErpHost(app);
        host.BaseUrl = $"http://127.0.0.1:{port}";

        app.MapGet("/api/products/schema", () =>
        {
            host.SeenPaths.Add("/api/products/schema");
            return Results.Json(new { testSchema = true });
        });

        app.MapMethods("/api/{**path}", new[] { "GET", "POST", "PUT", "DELETE", "PATCH" },
            async context =>
            {
                string body = string.Empty;
                if (context.Request.ContentLength is > 0)
                {
                    body = await new StreamReader(context.Request.Body).ReadToEndAsync();
                }

                var echo = new Dictionary<string, string?>
                {
                    ["path"] = context.Request.Path.ToString(),
                    ["method"] = context.Request.Method,
                    ["authorization"] = context.Request.Headers.Authorization.ToString(),
                    ["xUserId"] = context.Request.Headers["X-User-Id"].ToString(),
                    ["xUserName"] = context.Request.Headers["X-User-Name"].ToString(),
                    ["body"] = body
                };
                host.SeenPaths.Add(context.Request.Path.ToString());
                host.LastEcho = echo;

                context.Response.StatusCode = StatusCodes.Status200OK;
                context.Response.ContentType = "application/json";
                await context.Response.WriteAsync(JsonSerializer.Serialize(echo));
            });

        await app.StartAsync();
        return host;
    }

    public async ValueTask DisposeAsync()
    {
        await _app.DisposeAsync();
    }

    private static int GetFreeLoopbackPort()
    {
        using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        socket.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        return ((IPEndPoint)socket.LocalEndPoint).Port;
    }
}

/// <summary>
/// Fake Zitadel OIDC authority on a real loopback Kestrel socket: serves
/// /.well-known/openid-configuration and the matching JWKS for a test RSA
/// key, and issues RS256 access tokens the way Zitadel does (issuer = the
/// instance URL, configurable audience, sub + preferred_username claims).
/// </summary>
internal sealed class FakeZitadel : IAsyncDisposable
{
    private readonly WebApplication _app;
    private readonly RSA _rsa;
    private readonly RsaSecurityKey _signingKey;

    private FakeZitadel(WebApplication app, RSA rsa, RsaSecurityKey signingKey)
    {
        _app = app;
        _rsa = rsa;
        _signingKey = signingKey;
    }

    public string BaseUrl { get; private set; } = string.Empty;

    public static async Task<FakeZitadel> StartAsync()
    {
        // Arrange
        var port = GetFreeLoopbackPort();
        var baseUrl = $"http://127.0.0.1:{port}";

        var rsa = RSA.Create(2048);
        var signingKey = new RsaSecurityKey(rsa) { KeyId = "zitadel-test-key" };
        var parameters = rsa.ExportParameters(false);
        var jwksJson = JsonSerializer.Serialize(new
        {
            keys = new[]
            {
                new
                {
                    kty = "RSA",
                    use = "sig",
                    kid = signingKey.KeyId,
                    alg = "RS256",
                    n = Base64UrlEncode(parameters.Modulus!),
                    e = Base64UrlEncode(parameters.Exponent!)
                }
            }
        });

        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls(baseUrl);

        var app = builder.Build();
        var zitadel = new FakeZitadel(app, rsa, signingKey)
        {
            BaseUrl = baseUrl
        };

        app.MapGet("/.well-known/openid-configuration", () => Results.Text(
            JsonSerializer.Serialize(new
            {
                issuer = baseUrl,
                jwks_uri = $"{baseUrl}/.well-known/jwks.json"
            }),
            "application/json"));

        app.MapGet("/.well-known/jwks.json", () => Results.Text(jwksJson, "application/json"));

        await app.StartAsync();
        return zitadel;
    }

    public string CreateAccessToken(string subject, string userName, string audience)
    {
        // Act
        var token = new JwtSecurityToken(
            issuer: BaseUrl,
            audience: audience,
            claims: new[]
            {
                new Claim("sub", subject),
                new Claim("preferred_username", userName)
            },
            expires: DateTime.UtcNow.AddHours(1),
            signingCredentials: new SigningCredentials(_signingKey, SecurityAlgorithms.RsaSha256));
        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    public async ValueTask DisposeAsync()
    {
        await _app.DisposeAsync();
        _rsa.Dispose();
    }

    private static string Base64UrlEncode(byte[] value)
    {
        return Convert.ToBase64String(value).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    private static int GetFreeLoopbackPort()
    {
        using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        socket.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        return ((IPEndPoint)socket.LocalEndPoint).Port;
    }
}
