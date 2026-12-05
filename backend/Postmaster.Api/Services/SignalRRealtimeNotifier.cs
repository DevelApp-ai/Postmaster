using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.SignalR;

namespace Postmaster.Api.Services
{
    /// <summary>
    /// Realtime fan-out over the MessageHub SignalR context (M10, TDS v2.0
    /// §4.4). Event names match the MessageHub client API: ReceiveMessage for
    /// direct user notifications, ReceiveGroupMessage for group fan-out and
    /// ReceiveBroadcast for instance-wide broadcasts.
    /// </summary>
    public sealed class SignalRRealtimeNotifier : IRealtimeNotifier
    {
        /// <summary>
        /// SignalR client event for direct user notifications
        /// </summary>
        public const string UserEventName = "ReceiveMessage";

        /// <summary>
        /// SignalR client event for group notifications
        /// </summary>
        public const string GroupEventName = "ReceiveGroupMessage";

        /// <summary>
        /// SignalR client event for instance-wide broadcasts
        /// </summary>
        public const string BroadcastEventName = "ReceiveBroadcast";

        private readonly IHubContext<MessageHub> _hubContext;

        /// <summary>
        /// Initializes a new instance of the SignalRRealtimeNotifier class
        /// </summary>
        /// <param name="hubContext">The MessageHub hub context</param>
        public SignalRRealtimeNotifier(IHubContext<MessageHub> hubContext)
        {
            _hubContext = hubContext ?? throw new ArgumentNullException(nameof(hubContext));
        }

        /// <inheritdoc />
        public Task NotifyUserAsync(string userId, Message message, CancellationToken cancellationToken = default)
        {
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));
            if (message == null) throw new ArgumentNullException(nameof(message));

            // Clients.User targets every live connection of the user, so
            // multi-device sessions all receive the notification
            return _hubContext.Clients.User(userId).SendAsync(UserEventName, message, cancellationToken);
        }

        /// <inheritdoc />
        public Task NotifyGroupAsync(string groupName, Message message, CancellationToken cancellationToken = default)
        {
            if (string.IsNullOrEmpty(groupName)) throw new ArgumentNullException(nameof(groupName));
            if (message == null) throw new ArgumentNullException(nameof(message));

            return _hubContext.Clients.Group(groupName).SendAsync(GroupEventName, groupName, message, cancellationToken);
        }

        /// <inheritdoc />
        public Task BroadcastAsync(Message message, CancellationToken cancellationToken = default)
        {
            if (message == null) throw new ArgumentNullException(nameof(message));

            return _hubContext.Clients.All.SendAsync(BroadcastEventName, message, cancellationToken);
        }

        /// <inheritdoc />
        public Task<bool> IsUserOnlineAsync(string userId)
        {
            if (string.IsNullOrEmpty(userId)) throw new ArgumentNullException(nameof(userId));

            // The hub keeps the user -> connection map; a live entry means the
            // user has at least one connected SignalR client
            return Task.FromResult(MessageHub.TryGetUserConnection(userId, out _));
        }
    }
}
