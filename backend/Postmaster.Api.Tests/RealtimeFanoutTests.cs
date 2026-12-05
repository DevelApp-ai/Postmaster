using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR.Client;
using Postmaster.Api.Services;
using Xunit;

namespace Postmaster.Api.Tests;

/// <summary>
/// Realtime fan-out (M10, TDS v2.0 §4.4): authenticated services push
/// notifications through the /rt endpoints, and connected SignalR clients
/// receive them in real time. The hub connection runs over the in-memory
/// TestServer transport (negotiate via its handler, websocket via its
/// WebSocketClient), so the full negotiate - authenticate - route - push
/// pipeline is exercised.
/// </summary>
public class RealtimeFanoutTests
{
    [Fact]
    public async Task NotifyUser_ReachesConnectedClientInRealtime()
    {
        // Arrange
        await using var api = CreateFactory();
        var client = api.CreateClient();
        await using var connection = CreateHubConnection(api, TestTokenFactory.CreateDevToken());
        var received = new TaskCompletionSource<Message>(TaskCreationOptions.RunContinuationsAsynchronously);
        connection.On<Message>(SignalRRealtimeNotifier.UserEventName, message => received.TrySetResult(message));
        await connection.StartAsync();

        // Act
        using var request = new HttpRequestMessage(HttpMethod.Post, "/rt/notify/user/alice");
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer", TestTokenFactory.CreateDevToken());
        request.Content = new StringContent(
            """{"content":"order-shipped"}""", Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request);
        var winner = await Task.WhenAny(received.Task, Task.Delay(TimeSpan.FromSeconds(15)));

        // Assert
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Same(received.Task, winner);
        var delivered = await received.Task;
        Assert.Equal("order-shipped", delivered.Content);
        Assert.Equal("alice", delivered.RecipientId);
        Assert.Equal(SenderType.Service, delivered.SenderType);
    }

    [Fact]
    public async Task Broadcast_ReachesConnectedClientInRealtime()
    {
        // Arrange
        await using var api = CreateFactory();
        var client = api.CreateClient();
        await using var connection = CreateHubConnection(api, TestTokenFactory.CreateDevToken());
        var received = new TaskCompletionSource<Message>(TaskCreationOptions.RunContinuationsAsynchronously);
        connection.On<Message>(SignalRRealtimeNotifier.BroadcastEventName, message => received.TrySetResult(message));
        await connection.StartAsync();

        // Act
        using var request = new HttpRequestMessage(HttpMethod.Post, "/rt/broadcast");
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer", TestTokenFactory.CreateDevToken());
        request.Content = new StringContent(
            """{"content":"system-maintenance"}""", Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request);
        var winner = await Task.WhenAny(received.Task, Task.Delay(TimeSpan.FromSeconds(15)));

        // Assert
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Same(received.Task, winner);
        var delivered = await received.Task;
        Assert.Equal("system-maintenance", delivered.Content);
        Assert.Equal(SenderType.Service, delivered.SenderType);
    }

    [Fact]
    public async Task NotifyGroup_PersistsAndAccepts()
    {
        // Arrange
        await using var api = CreateFactory();
        var client = api.CreateClient();

        // Act
        using var request = new HttpRequestMessage(HttpMethod.Post, "/rt/notify/group/ops");
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer", TestTokenFactory.CreateDevToken());
        request.Content = new StringContent(
            """{"content":"sprint-42-started"}""", Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request);

        // Assert
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.False(string.IsNullOrEmpty(document.RootElement.GetString()));
    }

    [Fact]
    public async Task RealtimeEndpoints_RejectAnonymousRequests()
    {
        // Arrange
        await using var api = CreateFactory();
        var client = api.CreateClient();

        // Act + Assert
        using var notifyResponse = await client.PostAsync(
            "/rt/notify/user/alice",
            new StringContent("""{"content":"x"}""", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Unauthorized, notifyResponse.StatusCode);

        using var broadcastResponse = await client.PostAsync(
            "/rt/broadcast",
            new StringContent("""{"content":"x"}""", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Unauthorized, broadcastResponse.StatusCode);

        using var healthResponse = await client.GetAsync("/rt/health");
        Assert.Equal(HttpStatusCode.Unauthorized, healthResponse.StatusCode);
    }

    [Fact]
    public async Task Health_ReportsConnectedUsers()
    {
        // Arrange
        await using var api = CreateFactory();
        var client = api.CreateClient();
        await using var connection = CreateHubConnection(api, TestTokenFactory.CreateDevToken());
        await connection.StartAsync();

        // Act
        using var request = new HttpRequestMessage(HttpMethod.Get, "/rt/health");
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer", TestTokenFactory.CreateDevToken());
        using var response = await client.SendAsync(request);

        // Assert
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("ok", document.RootElement.GetProperty("status").GetString());
        Assert.True(document.RootElement.GetProperty("connectedUsers").GetInt32() >= 1,
            "a connected hub client must be counted");
    }

    private static WebApplicationFactory<Program> CreateFactory()
    {
        // Isolated disk message store per test so persisted notifications
        // never leak between runs
        var storePath = Path.Combine(Path.GetTempPath(), "postmaster-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(storePath);

        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Jwt:Key", TestTokenFactory.DevKey);
            builder.UseSetting("Jwt:Issuer", TestTokenFactory.DevIssuer);
            builder.UseSetting("Jwt:Audience", TestTokenFactory.DevAudience);
            builder.UseSetting("ConnectionStrings:MessageStorePath", storePath);
        });
    }

    private static HubConnection CreateHubConnection(WebApplicationFactory<Program> api, string token)
    {
        var server = api.Server;

        return new HubConnectionBuilder()
            .WithUrl("http://localhost/hub?access_token=" + token, options =>
            {
                options.HttpMessageHandlerFactory = _ => server.CreateHandler();
                options.WebSocketFactory = async (context, cancellationToken) =>
                {
                    var webSocketClient = server.CreateWebSocketClient();
                    return await webSocketClient.ConnectAsync(context.Uri, cancellationToken);
                };
            })
            .Build();
    }
}
