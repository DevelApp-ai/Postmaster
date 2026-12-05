using System;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Postmaster.Api.Tests;

/// <summary>
/// BFF reverse-proxy behavior (M10, TDS v2.0 §4.4): the /schemas/{module}.json
/// gateway is rewritten to ERP.Host's /api/{module}/schema endpoint, plugin
/// endpoints pass through with their body, the Authorization header is
/// forwarded untouched with the validated identity injected as X-User-Id /
/// X-User-Name headers, and anonymous requests are rejected. Postmaster runs
/// in its development symmetric-key mode; the fake ERP.Host listens on a
/// real loopback socket so YARP performs genuine HTTP forwarding.
/// </summary>
public class BffProxyTests
{
    [Fact]
    public async Task SchemaGateway_RewritesToHostSchemaEndpoint()
    {
        // Arrange
        await using var erp = await FakeErpHost.StartAsync();
        await using var api = CreateFactory(erp);
        var client = api.CreateClient();

        // Act
        using var response = await client.SendAsync(NewAuthenticatedRequest(
            HttpMethod.Get, "/schemas/products.json"));

        // Assert
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("""{"testSchema":true}""", await response.Content.ReadAsStringAsync());
        Assert.Contains("/api/products/schema", erp.SeenPaths);
    }

    [Fact]
    public async Task Proxy_ForwardsPluginEndpointAndBody()
    {
        // Arrange
        await using var erp = await FakeErpHost.StartAsync();
        await using var api = CreateFactory(erp);
        var client = api.CreateClient();

        // Act
        using var getRequest = client.SendAsync(NewAuthenticatedRequest(
            HttpMethod.Get, "/api/products/42"));
        using var getResponse = await getRequest;

        using var postRequest = NewAuthenticatedRequest(HttpMethod.Post, "/api/orders");
        postRequest.Content = new StringContent(
            """{"sku":"A-1","quantity":3}""", Encoding.UTF8, "application/json");
        using var postResponse = await client.SendAsync(postRequest);

        // Assert
        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);
        using var getDoc = JsonDocument.Parse(await getResponse.Content.ReadAsStringAsync());
        Assert.Equal("/api/products/42", getDoc.RootElement.GetProperty("path").GetString());

        Assert.Equal(HttpStatusCode.OK, postResponse.StatusCode);
        using var postDoc = JsonDocument.Parse(await postResponse.Content.ReadAsStringAsync());
        Assert.Equal("/api/orders", postDoc.RootElement.GetProperty("path").GetString());
        Assert.Equal(
            """{"sku":"A-1","quantity":3}""",
            postDoc.RootElement.GetProperty("body").GetString());
    }

    [Fact]
    public async Task Proxy_InjectsIdentityHeadersAndForwardsAuthorization()
    {
        // Arrange
        await using var erp = await FakeErpHost.StartAsync();
        await using var api = CreateFactory(erp);
        var client = api.CreateClient();
        var token = TestTokenFactory.CreateDevToken(subject: "alice", userName: "alice");

        // Act
        using var response = await client.SendAsync(NewAuthenticatedRequest(
            HttpMethod.Get, "/api/products/42", token));

        // Assert
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("alice", erp.LastEcho["xUserId"]);
        Assert.Equal("alice", erp.LastEcho["xUserName"]);
        Assert.Equal("Bearer " + token, erp.LastEcho["authorization"]);
    }

    [Fact]
    public async Task Proxy_RejectsAnonymousRequests()
    {
        // Arrange
        await using var erp = await FakeErpHost.StartAsync();
        await using var api = CreateFactory(erp);
        var client = api.CreateClient();

        // Act
        using var schemaResponse = await client.GetAsync("/schemas/products.json");
        using var apiResponse = await client.GetAsync("/api/products/42");

        // Assert
        Assert.Equal(HttpStatusCode.Unauthorized, schemaResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, apiResponse.StatusCode);
    }

    private static WebApplicationFactory<Program> CreateFactory(FakeErpHost erp)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Jwt:Key", TestTokenFactory.DevKey);
            builder.UseSetting("Jwt:Issuer", TestTokenFactory.DevIssuer);
            builder.UseSetting("Jwt:Audience", TestTokenFactory.DevAudience);
            builder.UseSetting(
                "ReverseProxy:Clusters:erp-host:Destinations:host:Address",
                erp.BaseUrl + "/");
        });
    }

    private static HttpRequestMessage NewAuthenticatedRequest(
        HttpMethod method, string path, string? token = null)
    {
        var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer", token ?? TestTokenFactory.CreateDevToken());
        return request;
    }
}
