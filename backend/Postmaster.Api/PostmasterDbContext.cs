using Microsoft.EntityFrameworkCore;

namespace Postmaster.Api
{
    /// <summary>
    /// Persistence context of the PostgreSQL message store (M10, TDS v2.0
    /// §4.4): PostgreSQL schema postmaster, table messages with a composite
    /// key over the stored copy (message id, owner type, owner id,
    /// direction) and a query index for the owner/direction/timestamp reads.
    /// </summary>
    public class PostmasterDbContext : DbContext
    {
        /// <summary>
        /// Initializes a new instance of the PostmasterDbContext class
        /// </summary>
        /// <param name="options">The context options</param>
        public PostmasterDbContext(DbContextOptions<PostmasterDbContext> options)
            : base(options)
        {
        }

        /// <summary>Stored message copies.</summary>
        public DbSet<MessageRecord> Messages => Set<MessageRecord>();

        /// <inheritdoc />
        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.HasDefaultSchema("postmaster");

            modelBuilder.Entity<MessageRecord>(entity =>
            {
                entity.ToTable("messages");
                entity.HasKey(record => new
                {
                    record.MessageId,
                    record.OwnerType,
                    record.OwnerId,
                    record.Direction
                });
                entity.Property(record => record.MessageId).HasMaxLength(64);
                entity.Property(record => record.OwnerType).HasMaxLength(16);
                entity.Property(record => record.OwnerId).HasMaxLength(256);
                entity.Property(record => record.Direction).HasMaxLength(16);
                entity.HasIndex(record => new
                {
                    record.OwnerType,
                    record.OwnerId,
                    record.Direction,
                    record.Timestamp
                });
            });
        }
    }
}
