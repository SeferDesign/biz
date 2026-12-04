# MCP server

The repository includes a stdio MCP server for calling the Biz REST API:

```bash
BIZ_API_URL=https://api.biz.loc:9443/v1 \
BIZ_API_TOKEN=local-development-api-token \
npm run mcp
```

Set `BIZ_API_TOKEN` to an API key or bearer token. The server provides a generic
`biz_api_request` tool and a `biz_api_openapi` tool for reading the API
specification.

## Remote endpoint

The API also hosts the same tools as a remote, stateless Streamable HTTP MCP
endpoint at `/v1/mcp` (for production, `https://api.biz.seferdesign.com/v1/mcp`).
Send `Authorization: Bearer <API key>`; the key is forwarded to the API, so each
client has exactly the access of its key. `biz_api_openapi` is served from the
bundled spec, so it works in production builds too.
