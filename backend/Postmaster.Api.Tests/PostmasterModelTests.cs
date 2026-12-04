using Microsoft.EntityFrameworkCore;
using Postmaster.Api;
using Xunit;

namespace Postmaster.Api.Tests;

/// <summary>
/// PostgreSQL mapping tests for the message store (M10, TDS v2.0 §4.4):
/// the model is built with the Npgsql provider without connecting (the
/// ErpLight convention) and asserts the org-standard schema, table,
/// composite key and the owner/direction/timestamp query index.
/// </summary>
public class PostmasterModelTests
{
    [Fact]
    public void PostmasterDbContext_UsesPostmasterSchemaAndMessagesTable()
    {
        // Arrange
        using var context = NewContext();

        // Act
        var entityType = context.Model.FindEntityType(typeof(MessageRecord));

        // Assert
        Assert.Equal("postmaster", context.Model.GetDefaultSchema());
        Assert.NotNull(entityType);
        Assert.Equal("messages", entityType!.GetTableName());
    }

    [Fact]
    public void Messages_HaveCompositeKeyOverTheStoredCopy()
    {
        // Arrange
        using var context = NewContext();
        var entityType = context.Model.FindEntityType(typeof(MessageRecord))!;

        // Act
        var primaryKey = entityType.FindPrimaryKey();

        // Assert: one row per stored copy (message id x owner x direction).
        Assert.NotNull(primaryKey);
        Assert.Equal(
            new[] { "MessageId", "OwnerType", "OwnerId", "Direction" },
            primaryKey!.Properties.Select(property => property.Name));
    }

    [Fact]
    public void Messages_HaveOwnerDirectionTimestampQueryIndex()
    {
        // Arrange
        using var context = NewContext();
        var entityType = context.Model.FindEntityType(typeof(MessageRecord))!;

        // Act + Assert: the read path filters owner + direction and orders by timestamp.
        Assert.Contains(entityType.GetIndexes(), index =>
            index.Properties.Select(property => property.Name)
                .SequenceEqual(new[] { "OwnerType", "OwnerId", "Direction", "Timestamp" }));
    }

    [Fact]
    public void MessageColumns_HaveBoundedLengths()
    {
        // Arrange
        using var context = NewContext();
        var entityType = context.Model.FindEntityType(typeof(MessageRecord))!;

        // Act
        var messageId = entityType.FindProperty(nameof(MessageRecord.MessageId));
        var ownerType = entityType.FindProperty(nameof(MessageRecord.OwnerType));
        var ownerId = entityType.FindProperty(nameof(MessageRecord.OwnerId));
        var direction = entityType.FindProperty(nameof(MessageRecord.Direction));

        // Assert
        Assert.Equal(64, messageId!.GetMaxLength());
        Assert.Equal(16, ownerType!.GetMaxLength());
        Assert.Equal(256, ownerId!.GetMaxLength());
        Assert.Equal(16, direction!.GetMaxLength());
    }

    private static PostmasterDbContext NewContext()
    {
        var options = new DbContextOptionsBuilder<PostmasterDbContext>()
            .UseNpgsql("Host=localhost;Database=postmaster")
            .Options;
        return new PostmasterDbContext(options);
    }
}
