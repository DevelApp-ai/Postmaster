using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Postmaster.Api.Tests;

/// <summary>
/// Messaging permission-layer token validation (M10, TDS v2.0 §4.4): the
/// development symmetric path and the Zitadel authority path must both
/// resolve the user identifier ("sub" / inbound-mapped "nameid") and reject
/// invalid tokens, mirroring the bearer middleware's dual-mode validation.
/// </summary>
public class JwtPermissionHandlerTests
{
    [Fact]
    public async Task ValidateToken_DevSymmetricToken_ReturnsUserIdentifier()
    {
        // Arrange
        var handler = new JwtPermissionHandler(CreateConfiguration(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = TestTokenFactory.DevKey
        }));
        var token = TestTokenFactory.CreateDevToken(subject: "alice", userName: "alice");

        // Act
        var userId = await handler.ValidateTokenAsync(token);

        // Assert
        Assert.Equal("alice", userId);
    }

    [Fact]
    public async Task ValidateToken_InvalidToken_ReturnsNull()
    {
        // Arrange
        var handler = new JwtPermissionHandler(CreateConfiguration(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = TestTokenFactory.DevKey
        }));

        // Act
        var userId = await handler.ValidateTokenAsync("not-a-jwt-token");

        // Assert
        Assert.Null(userId);
    }

    [Fact]
    public async Task ValidateToken_ZitadelToken_ReturnsSubject()
    {
        // Arrange
        await using var zitadel = await FakeZitadel.StartAsync();
        var handler = new JwtPermissionHandler(CreateConfiguration(new Dictionary<string, string?>
        {
            ["Jwt:Authority"] = zitadel.BaseUrl,
            ["Jwt:Audience"] = "postmaster",
            ["Jwt:RequireHttpsMetadata"] = "false"
        }));
        var token = zitadel.CreateAccessToken(subject: "1001", userName: "alice", audience: "postmaster");

        // Act
        var userId = await handler.ValidateTokenAsync(token);

        // Assert
        Assert.Equal("1001", userId);
    }

    [Fact]
    public async Task ValidateToken_ZitadelTokenWithWrongAudience_ReturnsNull()
    {
        // Arrange
        await using var zitadel = await FakeZitadel.StartAsync();
        var handler = new JwtPermissionHandler(CreateConfiguration(new Dictionary<string, string?>
        {
            ["Jwt:Authority"] = zitadel.BaseUrl,
            ["Jwt:Audience"] = "postmaster",
            ["Jwt:RequireHttpsMetadata"] = "false"
        }));
        var token = zitadel.CreateAccessToken(subject: "1001", userName: "alice", audience: "other-api");

        // Act
        var userId = await handler.ValidateTokenAsync(token);

        // Assert
        Assert.Null(userId);
    }

    private static IConfiguration CreateConfiguration(IEnumerable<KeyValuePair<string, string?>> settings)
    {
        return new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
    }
}
