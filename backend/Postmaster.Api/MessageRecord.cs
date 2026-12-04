using System;

namespace Postmaster.Api
{
    /// <summary>
    /// Persistence record for one stored copy of a <see cref="Message"/> in
    /// the PostgreSQL message store (M10, TDS v2.0 §4.4): a message routed
    /// between two parties is stored once per side (owner) and direction,
    /// mirroring the disk store's inbound/outbound folders.
    /// </summary>
    public class MessageRecord
    {
        /// <summary>Id of the stored message.</summary>
        public string MessageId { get; set; } = string.Empty;

        /// <summary>Owner kind of this copy: user, service or group.</summary>
        public string OwnerType { get; set; } = string.Empty;

        /// <summary>Owner identifier of this copy.</summary>
        public string OwnerId { get; set; } = string.Empty;

        /// <summary>Direction of this copy: inbound or outbound.</summary>
        public string Direction { get; set; } = string.Empty;

        /// <summary>Message timestamp, indexed for the read queries.</summary>
        public DateTime Timestamp { get; set; }

        /// <summary>Read flag of this copy.</summary>
        public bool IsRead { get; set; }

        /// <summary>Full message JSON payload.</summary>
        public string Payload { get; set; } = string.Empty;
    }

    /// <summary>
    /// Well-known owner type and direction values of the message store,
    /// shared by the disk and PostgreSQL implementations.
    /// </summary>
    public static class MessageStoreConstants
    {
        /// <summary>Owner type of user-owned copies.</summary>
        public const string OwnerTypeUser = "user";

        /// <summary>Owner type of service-owned copies.</summary>
        public const string OwnerTypeService = "service";

        /// <summary>Owner type of group-owned copies.</summary>
        public const string OwnerTypeGroup = "group";

        /// <summary>Direction of copies inbound to the owner.</summary>
        public const string DirectionInbound = "inbound";

        /// <summary>Direction of copies outbound from the owner.</summary>
        public const string DirectionOutbound = "outbound";
    }
}
