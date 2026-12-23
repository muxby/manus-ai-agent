# Preview tool metadata from a local MCP server

In **Settings → MCP Servers**, save a label and a loopback HTTP endpoint, for example `http://127.0.0.1:8765/mcp`. Start the trusted server separately. Saving, reopening the app and reading the list never contact any server. Select **Test & discover** for a one-time local check; cancel or leave settings to stop waiting.

The preview uses the [MCP Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports): it initializes, acknowledges initialization, then reads one `tools/list` page when the server advertises tools. It shows up to 40 tool names and short descriptions. No tool is called or added to Manus's agent. Discovery status means that a check succeeded, not that a connection is open.

Use **Inspect schemas** beside a discovered tool to see its advertised input and optional output shape as plain JSON. These are unverified metadata from the server, not validated forms. The preview never follows schema references, runs tools, or sends schema data to a model. Large or deeply nested schemas are omitted, and schemas are never saved to disk.

Only loopback HTTP without credentials, redirects, or URL query values is supported. Manus does not spawn a server command, then or on startup. The server must allow the app's exact Origin and, for session-based servers, expose the `MCP-Session-Id` response header to the app. Configure only the specific Origin that needs access; keep the server on loopback.
