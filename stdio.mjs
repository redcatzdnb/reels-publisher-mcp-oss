import {createInterface} from 'node:readline';
import worker from './chat-tools/dist/server/index.js';
import {readFileSync} from 'node:fs';

const env = {...process.env};
if (env.BRIDGE_KEY_FILE) env.BRIDGE_SIGNING_KEY = readFileSync(env.BRIDGE_KEY_FILE, 'utf8');
const versions = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
const respond = (id, result) => ({jsonrpc:'2.0', id, result});
const error = (id, code, message) => ({jsonrpc:'2.0', id, error:{code,message}});
const write = value => process.stdout.write(JSON.stringify(value) + '\n');

async function handle(message) {
  if (!message || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
    return error(message?.id ?? null, -32600, 'Invalid request');
  const {id,method,params} = message;
  if (id === undefined) return;
  if (method === 'initialize') {
    const requested = params?.protocolVersion;
    return respond(id, {protocolVersion:versions.has(requested)?requested:'2025-11-25',
      capabilities:{tools:{}},serverInfo:{name:'reels-publisher-mcp',version:'0.1.0-alpha'}});
  }
  if (method === 'ping') return respond(id,{});
  if (!['tools/list','tools/call'].includes(method)) return error(id,-32601,'Method not found');
  const token = env.MCP_ACCESS_TOKEN || 'stdio-process-local';
  const request = new Request('http://localhost/mcp',{method:'POST',
    headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(message)});
  const result = await worker.fetch(request,{...env,MCP_ACCESS_TOKEN:token});
  return result.json();
}

for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  let message;
  try { message = JSON.parse(line); }
  catch { write(error(null,-32700,'Parse error')); continue; }
  try {
    const response = await handle(message);
    if (response) write(response);
  } catch { write(error(message?.id ?? null,-32603,'Internal error')); }
}
