using System;
using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Postmaster.Api.Tests;

/// <summary>
/// Zitadel JWT validation (M10, TDS v2.0 §4.4): with Jwt:Authority set,
/// Postmaster validates RS256 tokens against the Zitadel instance via OIDC
/// discovery + JWKS with the configured audience. The fake Zitadel serves
/// discovery and key documents on a real loopback socket, so the bearer
/// middleware performs its genuine metadata and signature validation.
/// </summary>
public class ZitadelAuthTests
{
    [Fact]
    public async Task ZitadelJwt_IsAcceptedThroughSchemaGateway()
    {
        // Arrange
        await using var zitadel = await FakeZitadel.StartAsync();
        await using var erp = await FakeErpHost.StartAsync();
        await using var api = CreateFactory(zitadel, erp, audience: "postmaster");
        var client = api.CreateClient();
        var token = zitadel.CreateAccessToken(
            subject: "1001", userName: "alice", audience: "postmaster");

        // Act
        using var request = new HttpRequestMessage(HttpMethod.Get, "/schemas/orders.json");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await client.SendAsync(request);

        // Assert
        var decoded = new JwtSecurityTokenHandler().ReadJwtToken(token);
        using (var jwksClient = new HttpClient())
        {
            var jwksText = await jwksClient.GetStringAsync(zitadel.BaseUrl + "/.well-known/jwks.json");
            Assert.True(HttpStatusCode.OK == response.StatusCode,
                $"status={response.StatusCode}; kid={decoded.Header.Kid}; alg={decoded.Header.Alg}; typ={decoded.Header.Typ}; jwks={jwksText}");
        }
        Assert.Contains("/api/orders/schema", erp.SeenPaths);
        Assert.Equal("1001", erp.LastEcho["xUserId"]);
    }

    [Fact]
    public async Task ZitadelJwt_WithWrongAudienceIsRejected()
    {
        // Arrange
        await using var zitadel = await FakeZitadel.StartAsync();
        await using var erp = await FakeErpHost.StartAsync();
        await using var api = CreateFactory(zitadel, erp, audience: "postmaster");
        var client = api.CreateClient();
        var token = zitadel.CreateAccessToken(
            subject: "1001", userName: "alice", audience: "other-api");

        // Act
        using var request = new HttpRequestMessage(HttpMethod.Get, "/schemas/orders.json");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await client.SendAsync(request);

        // Assert
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    private static WebApplicationFactory<Program> CreateFactory(
        FakeZitadel zitadel, FakeErpHost erp, string audience)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Jwt:Authority", zitadel.BaseUrl);
            builder.UseSetting("Jwt:Audience", audience);

            // The fake Zitadel serves discovery + JWKS over plain HTTP on a
            // loopback socket; production keeps the secure HTTPS default.
            builder.UseSetting("Jwt:RequireHttpsMetadata", "false");
            builder.UseSetting(
                "ReverseProxy:Clusters:erp-host:Destinations:host:Address",
                erp.BaseUrl + "/");
        });
    }
}
