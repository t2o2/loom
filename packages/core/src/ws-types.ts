/** Message sent from the web UI (client) to the WebSocket server. */
export interface UserMessageClientMsg {
  type: "user_message";
  /** The orchestrator session this message is directed at. */
  sessionId: string;
  /** The user's message text. */
  content: string;
}
