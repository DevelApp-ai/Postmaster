using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;

namespace Postmaster.Api
{
    /// <summary>
    /// Implementation of IMessageStore over PostgreSQL (M10, TDS v2.0 §4.4):
    /// the disk store's inbound/outbound folders become rows in the
    /// postmaster.messages table of the org-standard database - one row per
    /// stored copy of a message, with the full message JSON kept in the
    /// payload column. Selected with MessageStore:Provider=postgres.
    /// </summary>
    public class PostgresMessageStore : IMessageStore
    {
        private static readonly JsonSerializerOptions JsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        };

        private readonly PostmasterDbContext _context;

        /// <summary>
        /// Initializes a new instance of the PostgresMessageStore class
        /// </summary>
        /// <param name="context">The persistence context</param>
        public PostgresMessageStore(PostmasterDbContext context)
        {
            _context = context ?? throw new ArgumentNullException(nameof(context));
        }

        /// <inheritdoc />
        public async Task StoreUserMessageAsync(string userId, Message message, bool isInbound)
        {
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(userId, MessageStoreConstants.OwnerTypeUser, isInbound, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task StoreServiceMessageAsync(string serviceName, Message message, bool isInbound)
        {
            if (string.IsNullOrEmpty(serviceName)) throw new ArgumentNullException(nameof(serviceName));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(serviceName, MessageStoreConstants.OwnerTypeService, isInbound, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task StoreGroupMessageAsync(string groupName, Message message, bool isInbound)
        {
            if (string.IsNullOrEmpty(groupName)) throw new ArgumentNullException(nameof(groupName));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(groupName, MessageStoreConstants.OwnerTypeGroup, isInbound, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task<IEnumerable<Message>> GetUserMessagesAsync(string userId, bool isInbound, DateTime? fromDate = null, bool unreadOnly = false)
        {
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));

            return await GetAsync(userId, MessageStoreConstants.OwnerTypeUser, isInbound, fromDate, unreadOnly);
        }

        /// <inheritdoc />
        public async Task<IEnumerable<Message>> GetServiceMessagesAsync(string serviceName, bool isInbound, DateTime? fromDate = null)
        {
            if (string.IsNullOrEmpty(serviceName)) throw new ArgumentNullException(nameof(serviceName));

            return await GetAsync(serviceName, MessageStoreConstants.OwnerTypeService, isInbound, fromDate, unreadOnly: false);
        }

        /// <inheritdoc />
        public async Task<IEnumerable<Message>> GetGroupMessagesAsync(string groupName, bool isInbound, DateTime? fromDate = null)
        {
            if (string.IsNullOrEmpty(groupName)) throw new ArgumentNullException(nameof(groupName));

            return await GetAsync(groupName, MessageStoreConstants.OwnerTypeGroup, isInbound, fromDate, unreadOnly: false);
        }

        /// <inheritdoc />
        public async Task MarkMessageAsReadAsync(string messageId)
        {
            if (string.IsNullOrEmpty(messageId)) throw new ArgumentNullException(nameof(messageId));

            var copies = await _context.Messages
                .Where(record => record.MessageId == messageId)
                .ToListAsync();
            if (copies.Count == 0)
            {
                throw new FileNotFoundException($"Message with ID {messageId} not found");
            }

            foreach (var copy in copies)
            {
                copy.IsRead = true;
            }

            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task<bool> UserHasUnreadMessagesAsync(string userId)
        {
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));

            return await _context.Messages.AnyAsync(record =>
                record.OwnerType == MessageStoreConstants.OwnerTypeUser &&
                record.OwnerId == userId &&
                record.Direction == MessageStoreConstants.DirectionInbound &&
                !record.IsRead);
        }

        /// <inheritdoc />
        public async Task RouteUserToUserMessageAsync(string senderId, string recipientId, Message message)
        {
            if (string.IsNullOrEmpty(senderId)) throw new ArgumentNullException(nameof(senderId));
            if (string.IsNullOrEmpty(recipientId)) throw new ArgumentNullException(nameof(recipientId));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(senderId, MessageStoreConstants.OwnerTypeUser, isInbound: false, message);
            AddCopy(recipientId, MessageStoreConstants.OwnerTypeUser, isInbound: true, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task RouteUserToServiceMessageAsync(string userId, string serviceName, Message message)
        {
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));
            if (string.IsNullOrEmpty(serviceName)) throw new ArgumentNullException(nameof(serviceName));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(userId, MessageStoreConstants.OwnerTypeUser, isInbound: false, message);
            AddCopy(serviceName, MessageStoreConstants.OwnerTypeService, isInbound: true, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task RouteServiceToUserMessageAsync(string serviceName, string userId, Message message)
        {
            if (string.IsNullOrEmpty(serviceName)) throw new ArgumentNullException(nameof(serviceName));
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(serviceName, MessageStoreConstants.OwnerTypeService, isInbound: false, message);
            AddCopy(userId, MessageStoreConstants.OwnerTypeUser, isInbound: true, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task RouteUserToGroupMessageAsync(string userId, string groupName, Message message)
        {
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));
            if (string.IsNullOrEmpty(groupName)) throw new ArgumentNullException(nameof(groupName));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(userId, MessageStoreConstants.OwnerTypeUser, isInbound: false, message);
            AddCopy(groupName, MessageStoreConstants.OwnerTypeGroup, isInbound: true, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task RouteServiceToGroupMessageAsync(string serviceName, string groupName, Message message)
        {
            if (string.IsNullOrEmpty(serviceName)) throw new ArgumentNullException(nameof(serviceName));
            if (string.IsNullOrEmpty(groupName)) throw new ArgumentNullException(nameof(groupName));
            if (message == null) throw new ArgumentNullException(nameof(message));

            AddCopy(serviceName, MessageStoreConstants.OwnerTypeService, isInbound: false, message);
            AddCopy(groupName, MessageStoreConstants.OwnerTypeGroup, isInbound: true, message);
            await _context.SaveChangesAsync();
        }

        /// <inheritdoc />
        public async Task RouteGroupToMembersMessageAsync(string groupName, Message message, IPermissionHandler permissionHandler)
        {
            if (string.IsNullOrEmpty(groupName)) throw new ArgumentNullException(nameof(groupName));
            if (message == null) throw new ArgumentNullException(nameof(message));
            if (permissionHandler == null) throw new ArgumentNullException(nameof(permissionHandler));

            var members = await permissionHandler.GetGroupMembersAsync(groupName);

            AddCopy(groupName, MessageStoreConstants.OwnerTypeGroup, isInbound: false, message);
            foreach (var userId in members)
            {
                AddCopy(userId, MessageStoreConstants.OwnerTypeUser, isInbound: true, message);
            }

            await _context.SaveChangesAsync();
        }

        private void AddCopy(string ownerId, string ownerType, bool isInbound, Message message)
        {
            _context.Messages.Add(new MessageRecord
            {
                MessageId = message.Id,
                OwnerType = ownerType,
                OwnerId = ownerId,
                Direction = isInbound
                    ? MessageStoreConstants.DirectionInbound
                    : MessageStoreConstants.DirectionOutbound,
                Timestamp = message.Timestamp,
                IsRead = message.IsRead,
                Payload = JsonSerializer.Serialize(message, JsonOptions)
            });
        }

        private async Task<List<Message>> GetAsync(string ownerId, string ownerType, bool isInbound, DateTime? fromDate, bool unreadOnly)
        {
            var direction = isInbound
                ? MessageStoreConstants.DirectionInbound
                : MessageStoreConstants.DirectionOutbound;

            IQueryable<MessageRecord> query = _context.Messages
                .Where(record => record.OwnerType == ownerType && record.OwnerId == ownerId && record.Direction == direction);
            if (fromDate.HasValue)
            {
                query = query.Where(record => record.Timestamp >= fromDate.Value);
            }
            if (unreadOnly)
            {
                query = query.Where(record => !record.IsRead);
            }

            var records = await query.OrderBy(record => record.Timestamp).ToListAsync();
            return records
                .Select(record => JsonSerializer.Deserialize<Message>(record.Payload, JsonOptions)!) 
                .ToList();
        }
    }
}
