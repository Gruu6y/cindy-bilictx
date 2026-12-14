# billion-context

Native `billion-context` (Bili) context compression for authorized Cindy companion main chats and individually enabled tasks. The active conversation model writes summaries to fold earlier context while preserving the original Cindy chat history.

The overview counts saved replies in local companion main chats with Bili history, including turns before setup. Cache hits are weighted by input. USD estimates come from Cindy. Adapter 6 records verified new single-request turns in the Bili ledger. If you retained an older adapter, activate the bundled component under Versions. The two totals overlap.

Adapter 7 tracks net token savings from verified post-fold receipts. Covered tokens accrue per request. Replay costs and a one-time summary charge are deducted. Dollar payback uses Bili’s cached-content credit and Cindy’s tiered reference prices at settlement. Missing rates leave the USD balance unavailable. Earlier requests without receipts are excluded.

## Getting Started

1. Install and enable **billion-context**.
2. For a companion, use **Main Chat Plugins** for its main chat or **Delegated session plugins** for tasks it delegates, where supported by Cindy. For an individual task, open **Task Plugins**, choose **billion-context** under model request controls, and choose to continue normally on failure.
3. To customize thresholds or retention, create `~/.config/billion-candy/compress.jsonc` (supports `XDG_CONFIG_HOME`). For example, use `{"nudgeGrowthTokens": 12000, "preserveRecentMessages": 8}`. The plugin uses upstream defaults if the file is absent and applies changes after the worker restarts.

The history permission in the installation prompt allows the plugin to read usage saved by Cindy. The control group includes write access. This plugin uses only `get_session_runtime` and `get_session_context_window` from that group to read usage and capacity for the bound companion chat. A companion’s Main Chat Plugins setting controls whether Bili can receive model requests for compression.

On the local desktop, open the context indicator under the main chat's input box to see the estimate source, compression status, Bili processing time, compressed tokens and the three most recent folds. The plugin prefers a Bili snapshot, then the host count (`source: cindy`), then a full input estimate or a single recorded request. Built-in and external ACP engines can report occupancy through Cindy even when compression is unavailable. The ring and percentage appear only when a window limit is known. A dash indicates unavailable occupancy.

In `status`, `currentContext` gives the available estimate and its source for this chat. `currentCompression` reports whether Bili is waiting for a request, ready to compress or unavailable. If a turn completes with usage but Bili received no request body, compression is unavailable for that turn. For Codex, `currentGateway` shows tool declaration counts and the matching result. Instance counters span multiple chats.

On hosts with task digests, the plugin checks the chat's queue and most recent route change time to hide old usage while waiting for new measurements. Input estimates show token counts only. Percentages use the same Bili snapshot or an available host window matching the session, engine, model and provider. During a turn, the host count appears after an observed change or on completion.

Open Token usage to switch between this turn and session totals. While the main chat's status bar is visible, the plugin refreshes usage about every 3.5 seconds, reading up to eight recent messages. The `status` tool also checks recent records before returning a cached estimate. Session totals use the current chat's saved assistant replies and refresh to reflect edits and deletions. Cindy's history API returns records that include message content. The plugin extracts usage and the identifiers it needs, without forwarding that content to the Node worker or storing it for usage statistics. The cache hit rate is weighted by input tokens. When reported input is unavailable, the turn view can show a labeled estimate of the latest payload, excluding server-retained history.

Cindy 0.1.174 and 0.1.177 hide plugin status bars when you view a companion on another computer through Device Link. Compression depends on the grants and model request hooks on the computer running the companion. You can also ask the companion to run billion-context `status`. When available, `currentContext` reports the live window estimate for that chat. An unchanged full Responses request can supply an input estimate when Bili cannot prepare a view.

## Compatibility

| Route / Scope | Status | Behavior |
| --- | --- | --- |
| Pi | Native compression | Supports Anthropic Messages, OpenAI Chat, full-history Responses, and Gemini API |
| Claude Code / Codex | Native compression when the request is available | Supports Anthropic Messages with `ToolSearch` and full-history Responses with Codex `exec` or a direct Cindy tool declaration. Incremental Responses requests pass through. A pending summary can apply when the host sends full input with the same history. |
| ACP with Cindy-managed model routing | Requires support in Cindy and the harness | Supports Anthropic Messages, OpenAI Chat, full-history Responses, and full-history Gemini API requests with a Cindy tool gateway. Grok uses its MCP catalog. Antigravity supports direct and lazy-loaded MCP tools. Gemini requests using explicit cached content pass through unchanged. |
| Kiro CLI 3.9.0 | Cindy integration pending | Kiro owns its session history and compaction. The standalone Bili launcher uses a separate TLS proxy, outside Cindy's per-conversation grants. [Kiro model endpoint request](https://github.com/kirodotdev/Kiro/issues/9568) |
| Connections without a model request hook | Pass-through | This includes direct subscription connections, SSH, and hosted devices when they do not expose the request body |
| Ordinary tasks and companion delegations | Independent grants | Enable an individual task under Task Plugins, or choose Delegated session plugins on a companion |

To use Bili on an eligible local Codex subscription session that sends incremental requests, turn off **Codex server compaction** in Cindy's Personalization settings. When Codex next starts or resumes, it selects native local summarization and sends full history over HTTP. The setting applies across local Codex sessions. Bili still requires authorization for the main chat or the companion's delegated tasks.

> Only the native `compress` tool is bound (`decompress`, `search_context`, and `acp_status` are not exposed). Refer to your Cindy chat history whenever you need the full original messages.

## Configuration & Privacy

- **Separate compression settings**: The plugin accepts supported Bili compression options in its dedicated file. Copy only the options you want to keep. The plugin never opens the standalone Bili configuration or its credential files. The active conversation model writes the summaries.
- **Original history preserved**: Folding applies only to the context view sent to the model; original messages stay intact in Cindy's chat history and local Bili state.
- **Isolated state & safe fallback**: Local state under `~/.local/share/billion-candy/` is isolated by account, main-chat or task session, protocol, and verified history lineage. Revoking authorization restores the original request path.

## Requirements & Bili Components

- Plugin settings are split into **Overview**, **Sessions**, **Logs**, and **Versions**. Search Bili sessions by name or ID and filter by live or history. Expand a session to see its context occupancy, compression blocks, recent folds, and available usage. Global usage, cache hit rate, and payback use native-ledger samples attributable to individual requests. Cindy turn totals are available in the companion chat's Token usage popover. From 0.3.3 on, restarts and in-place upgrades retain counters, reported usage, the 128 most recent session summaries and the last 100 events. Older in-memory logs cannot be recovered. Expired message references and pending summaries are never restored.
- Requires **Cindy 0.1.165** or later. Cindy-managed ACP routing and independent delegation grants require the [Cindy 0.1.172 release](https://github.com/makecindy/cindy/releases/tag/v0.1.172) containing [#16583](https://github.com/makecindy/cindy/pull/16583), or a later release.
- Installing a new plugin package keeps your active Bili build, adapter, and state. On first use with no local engine, the plugin verifies and caches the bundled component before starting it. Recovery tries the saved engine and its checkpoints first.
- Plugin-managed local components can provide statistics directly. For older adapters on the same upstream build, the bundled reader can read the active component's session data. A separately installed Bili CLI uses its own state.
- To upgrade the active engine or adapter, select **Enable bundled component v…** under **Versions**. The switch copies the session state. Restore the previous engine and its original state under **Local versions**. Use **Check for updates** to query the latest upstream stable release.

### Move from the local development copy to the marketplace copy

1. Keep the development copy installed and update it in place to a build with **Development data migration**. In its settings, open **Versions** and select **Prepare snapshot**.
2. Install the marketplace copy on the same desktop and under the same Cindy account. Before authorizing compression in it, open **Versions** and select **Import development data**.
3. Authorize the marketplace copy for your chats or tasks. It starts with the copied engine, rollback checkpoints, Bili sessions, and usage. Use **Enable bundled component v…** whenever you decide to switch engines.

The development copy retains its own data and can still be used. Migration requires a Cindy Desktop install with an identifiable account-scoped plugin directory and a marketplace copy that has yet to store compression or usage data. Cindy permissions are granted separately for each installation.

## Feedback

Report bugs or suggest improvements in the [cindy-bilictx issue tracker](https://github.com/RuisongZhou/cindy-bilictx/issues).
