import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileMcpSelection} from '../src/terminal/mcp-selection.ts';

test('refreshing the PROFILE schema retains selected MCP servers and reports removed selections',()=>{
  const bool={type:'boolean'};
  const schema={properties:{asAdministrator:bool,mcp:{properties:{pappai:bool,unchanged:bool,new_server:bool}}}};
  const result=reconcileMcpSelection(
    '{"asAdministrator":true,"mcp":{"pappai":false,"unchanged":true,"removed":true}}',schema);
  assert.deepEqual(result.removed,['removed']);
  assert.deepEqual(JSON.parse(result.text),{
    asAdministrator:true,mcp:{pappai:false,unchanged:true,new_server:false},
  });
  assert.deepEqual(JSON.parse(reconcileMcpSelection('{}',schema).text),{
    asAdministrator:false,mcp:{pappai:true,unchanged:false,new_server:false},
  });
  assert.equal(reconcileMcpSelection('{"mcp":[]}',schema),undefined);
});
