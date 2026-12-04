using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Postmaster.Api;
using Xunit;

namespace Postmaster.Api.Tests;

/// <summary>
/// Behavior tests for the PostgreSQL message store (M10, TDS v2.0 §4.4):
/// routing stores one copy per side, reads honor the direction, date and
/// unread filters, and read-marking touches every stored copy of a message.
/// The store logic runs on the EF InMemory provider; the PostgreSQL mapping
/// itself is covered by <see cref="PostmasterModelTests"/>.
/// </summary>
public class PostgresMessageStoreTests
{
    [Fact]
    public async Task StoreUserMessage_PersistsCopyWithOwnerAndDirection()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);
        var message = NewMessage("hello");

        // Act
        await store.StoreUserMessageAsync("alice", message, isInbound: true);

        // Assert
        var stored = await context.Messages.ToListAsync();
        var record = Assert.Single(stored);
        Assert.Equal(message.Id, record!.MessageId);
        Assert.Equal(MessageStoreConstants.OwnerTypeUser, record.OwnerType);
        Assert.Equal("alice", record.OwnerId);
        Assert.Equal(MessageStoreConstants.DirectionInbound, record.Direction);
    }

    [Fact]
    public async Task RouteUserToUser_StoresOutboundForSenderAndInboundForRecipient()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);
        var message = NewMessage("hi bob");

        // Act
        await store.RouteUserToUserMessageAsync("alice", "bob", message);

        // Assert
        var stored = await context.Messages.ToListAsync();
        Assert.Equal(2, stored.Count);
        Assert.Contains(stored, record =>
            record.OwnerId == "alice" && record.Direction == MessageStoreConstants.DirectionOutbound);
        Assert.Contains(stored, record =>
            record.OwnerId == "bob" && record.Direction == MessageStoreConstants.DirectionInbound);
    }

    [Fact]
    public async Task GetUserMessages_RoundTripsTheMessagePayload()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);
        var message = NewMessage("round trip");
        await store.StoreUserMessageAsync("alice", message, isInbound: true);

        // Act
        var messages = await store.GetUserMessagesAsync("alice", isInbound: true);

        // Assert
        var restored = Assert.Single(messages);
        Assert.Equal(message.Id, restored!.Id);
        Assert.Equal("round trip", restored.Content);
        Assert.Equal("alice", restored.SenderId);
    }

    [Fact]
    public async Task GetUserMessages_FiltersByDirectionDateAndUnreadFlag()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);
        var old = NewMessage("old");
        old.Timestamp = DateTime.UtcNow.AddDays(-5);
        var fresh = NewMessage("fresh");
        await store.StoreUserMessageAsync("alice", old, isInbound: true);
        await store.StoreUserMessageAsync("alice", fresh, isInbound: true);
        await store.StoreUserMessageAsync("alice", NewMessage("outgoing"), isInbound: false);

        // Act
        var recent = await store.GetUserMessagesAsync("alice", isInbound: true, fromDate: DateTime.UtcNow.AddDays(-1));
        var unread = await store.GetUserMessagesAsync("alice", isInbound: true, unreadOnly: true);

        // Assert
        Assert.Single(recent);
        Assert.Equal(2, unread.Count());
    }

    [Fact]
    public async Task MarkMessageAsRead_MarksEveryStoredCopy()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);
        var message = NewMessage("read me");
        await store.RouteUserToUserMessageAsync("alice", "bob", message);

        // Act
        await store.MarkMessageAsReadAsync(message.Id);

        // Assert
        var stored = await context.Messages.ToListAsync();
        Assert.Equal(2, stored.Count);
        Assert.All(stored, record => Assert.True(record.IsRead));
    }

    [Fact]
    public async Task MarkMessageAsRead_ThrowsWhenMessageUnknown()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);

        // Act + Assert
        await Assert.ThrowsAsync<FileNotFoundException>(
            () => store.MarkMessageAsReadAsync("missing"));
    }

    [Fact]
    public async Task UserHasUnreadMessages_ReflectsInboundUnreadCopies()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);
        var message = NewMessage("unread?");
        await store.RouteUserToUserMessageAsync("alice", "bob", message);

        // Act
        var before = await store.UserHasUnreadMessagesAsync("bob");
        await store.MarkMessageAsReadAsync(message.Id);
        var after = await store.UserHasUnreadMessagesAsync("bob");

        // Assert
        Assert.True(before);
        Assert.False(after);
    }

    [Fact]
    public async Task RouteGroupToMembers_StoresGroupOutboundAndMemberInbound()
    {
        // Arrange
        await using var context = NewContext();
        var store = new PostgresMessageStore(context);
        var message = NewMessage("hello group");

        // Act
        await store.RouteGroupToMembersMessageAsync("team", message, new FakePermissionHandler());

        // Assert: group outbound plus one inbound copy per member.
        var stored = await context.Messages.ToListAsync();
        Assert.Equal(3, stored.Count);
        Assert.Contains(stored, record =>
            record.OwnerId == "team" &&
            record.OwnerType == MessageStoreConstants.OwnerTypeGroup &&
            record.Direction == MessageStoreConstants.DirectionOutbound);
        Assert.Equal(2, stored.Count(record =>
            record.Direction == MessageStoreConstants.DirectionInbound &&
            (record.OwnerId == "alice" || record.OwnerId == "bob")));
    }

    private static PostmasterDbContext NewContext()
    {
        var options = new DbContextOptionsBuilder<PostmasterDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new PostmasterDbContext(options);
    }

    private static Message NewMessage(string content) => new()
    {
        Content = content,
        SenderId = "alice",
        SenderType = SenderType.User,
        RecipientId = "bob",
        RecipientType = RecipientType.User,
        Timestamp = DateTime.UtcNow
    };

    private sealed class FakePermissionHandler : IPermissionHandler
    {
        public Task<bool> IsUserInGroupAsync(string userId, string groupName) => Task.FromResult(true);

        public Task<System.Collections.Generic.IEnumerable<string>> GetUserGroupsAsync(string userId)
            => Task.FromResult(System.Collections.Generic.IEnumerable.Empty<string>());

        public Task<System.Collections.Generic.IEnumerable<string>> GetGroupMembersAsync(string groupName)
            => Task.FromResult<System.Collections.Generic.IEnumerable<string>>(new[] { "alice", "bob" });

        public Task AddUserToGroupAsync(string userId, string groupName) => Task.CompletedTask;

        public Task RemoveUserFromGroupAsync(string userId, string groupName) => Task.CompletedTask;

        public Task CreateGroupAsync(string groupName, string creatorId) => Task.CompletedTask;

        public Task DeleteGroupAsync(string groupName) => Task.CompletedTask;

        public Task<string> ValidateTokenAsync(string token) => Task.FromResult<string>(string.Empty);

        public Task<bool> HasPermissionAsync(string userId, string resourceName, PermissionType permissionType)
            => Task.FromResult(true);
    }
}
