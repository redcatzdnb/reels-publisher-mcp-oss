import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('official SDK connects to a fresh installation without production credentials', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['stdio.mjs'],
    env: {GAS_URL:'',BRIDGE_SIGNING_KEY:'',BRIDGE_KEY_FILE:'',MCP_ACCESS_TOKEN:''}
  });
  const client = new Client({name:'isolated-smoke-test',version:'1.0.0'});
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion().version,'0.1.0-alpha');
    await client.ping();
    const {tools} = await client.listTools();
    assert.equal(new Set(tools.map(tool => tool.name)).size,17);
    const result = await client.callTool({name:'instagram_status',arguments:{}});
    assert.equal(result.isError,true);
    assert.match(result.content[0].text,/not configured/);
  } finally { await client.close(); }
});
