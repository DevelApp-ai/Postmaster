using System.Threading;
using System.Threading.Tasks;

namespace Postmaster.Api.Services
{
    /// <summary>
    /// Pushes routed messages out to connected SignalR clients in real time
    /// (M10, TDS v2.0 §4.4 realtime fan-out). Implemented by
    /// SignalRRealtimeNotifier over the MessageHub hub context; the /rt
    /// service endpoints use it to fan notifications out to clients.
    /// </summary>
    public interface IRealtimeNotifier
    {
        /// <summary>
        /// Pushes a message to every connected client of a user
        /// </summary>
        /// <param name="userId">The recipient user identifier</param>
        /// <param name="message">The message to deliver</param>
        /// <param name="cancellationToken">Cancellation token</param>
        /// <returns>Task representing the asynchronous operation</returns>
        Task NotifyUserAsync(string userId, Message message, CancellationToken cancellationToken = default);

        /// <summary>
        /// Pushes a message to every connected client in a group
        /// </summary>
        /// <param name="groupName">The recipient group name</param>
        /// <param name="message">The message to deliver</param>
        /// <param name="cancellationToken">Cancellation token</param>
        /// <returns>Task representing the asynchronous operation</returns>
        Task NotifyGroupAsync(string groupName, Message message, CancellationToken cancellationToken = default);

        /// <summary>
        /// Pushes a message to every connected client on the instance
        /// </summary>
        /// <param name="message">The message to broadcast</param>
        /// <param name="cancellationToken">Cancellation token</param>
        /// <returns>Task representing the asynchronous operation</returns>
        Task BroadcastAsync(Message message, CancellationToken cancellationToken = default);

        /// <summary>
        /// Checks whether a user has at least one live SignalR connection
        /// </summary>
        /// <param name="userId">The user identifier</param>
        /// <returns>True if the user is connected, otherwise false</returns>
        Task<bool> IsUserOnlineAsync(string userId);
    }
}
