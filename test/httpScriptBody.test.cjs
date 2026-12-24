const assert = require('node:assert/strict');
const test = require('node:test');
const { registerTools } = require('../build/tools.js');
const { lemonApi } = require('../build/apiClient.js');

const tools = new Map();
registerTools({ registerTool(name, _options, handler) { tools.set(name, handler); } });
const feature = {
  supported: true, version: 1, modes: ['bytes'], scopes: ['request','response'],
  input: 'bodyBytes', outputs: ['bytes','base64','text'], portable_schema_version: 7,
};
const bytes = { script_id: 7, phase: 'body', body_mode: 'bytes' };
const scopedFeature = { supported:true, version:1, modes:['bytes_scoped'], scopes:['request','response'],
  field:'body_mime_types', max_types:64, max_type_bytes:128, portable_schema_version:8 };
const scoped = { ...bytes, body_mode:'bytes_scoped', body_mime_types:['application/octet-stream'] };
function action(config = bytes, scope = 'response') {
  return { enabled: true, order: 0, scope, action: 'js', config: JSON.stringify(config) };
}
const input = (actions, rule = {}) => ({
  rule_json: JSON.stringify({ name: 'Bytes', enabled: true, priority: 1, ...rule }),
  groups_json: JSON.stringify([{group_key:'00000000-0000-4000-8000-000000000001', enabled:true, order:0,
    allows_match_all:false, conditions:[{field:'host',op:'eq',value:'api.example.test'}], actions}]),
});
const save = (...args) => tools.get('upsert_rewrite_rule')(input(...args));
function mock(t, capability = feature, scopedCapability = undefined) {
  const calls = [];
  const original = { get: lemonApi.get, post: lemonApi.post, put: lemonApi.put };
  t.after(() => Object.assign(lemonApi, original));
  lemonApi.get = async path => {
    calls.push({method:'GET',path});
    if (capability instanceof Error) throw capability;
    return {http_script_binary_body: capability, http_script_scoped_mime: scopedCapability};
  };
  for (const verb of ['post','put']) lemonApi[verb] = async (path, body) => {
    calls.push({method:verb.toUpperCase(),path,body});
    return {success:true,persisted:true,runtime_applied:true,id_text:'7'};
  };
  return calls;
}

test('custom MIME is canonical per binding, including disabled groups and mixed local rules', async t => {
  const calls = mock(t, feature, scopedFeature);
  const request = action({...scoped, script_id:'9223372036854775807',
    body_mime_types:[' Application/X-Protobuf ', 'application/x-protobuf', 'application/protobuf']},'request');
  const response = {...action(scoped), order:1, enabled:false};
  const inherited = {...action(), order:2};
  for (const id of [undefined, '9007199254740993']) {
    const args = input([request, response, inherited], { id, enabled:false });
    const groups = JSON.parse(args.groups_json);
    groups[0].enabled = false;
    args.groups_json = JSON.stringify(groups);
    const result = await tools.get('upsert_rewrite_rule')(args);
    assert.equal(result.isError, undefined);
    assert.equal(calls.at(-2).path, '/api/rewrite/capabilities');
    const { body, method } = calls.at(-1);
    assert.equal(method, id ? 'PUT' : 'POST');
    assert.equal(body.http_script_scoped_mime_version,1);
    assert.deepEqual(JSON.parse(body.groups[0].actions[0].config), {...scoped,
      script_id:'9223372036854775807',body_mime_types:['application/protobuf','application/x-protobuf']});
    assert.deepEqual(body.groups[0].actions.slice(1), [response, inherited]);
  }
  assert.deepEqual(calls.map(call => call.method), ['GET','POST','GET','PUT']);
  const schema = await tools.get('get_rewrite_schema')({});
  assert.match(schema.content[0].text, /advertises http_script_scoped_mime version 1/);
  assert.match(schema.content[0].text, /"body_mode":"bytes_scoped"/);
  // Explicitly replacing the last scoped action must also be possible.
  assert.equal((await save([action({script_id:7})],{id:'7'})).isError, undefined);
  assert.equal(calls.at(-1).body.http_script_scoped_mime_version,1);
});

test('missing scoped capability blocks even disabled scoped actions but allows a disable-only PUT', async t => {
  for (const change of [null, {supported:false}, {version:2}, {modes:['bytes']}, {field:'mime_types'},
    {scopes:['request']}, {portable_schema_version:7}, {max_types:63}, {max_type_bytes:129}]) {
    await t.test(JSON.stringify(change), async sub => {
      const calls = mock(sub, feature, change && {...scopedFeature,...change});
      const actions = [action(), {...action({...scoped, body_mime_types:[' Application/Octet-Stream ']}),enabled:false,order:1}];
      for (const meta of [{}, {id:'7'}, {enabled:false}]) {
        const result = await save(actions, meta);
        assert.equal(result.isError,true);
        assert.match(result.content[0].text,/http_script_scoped_mime/);
      }
      assert.ok(calls.every(c => c.method === 'GET'));
      const schema = await tools.get('get_rewrite_schema')({});
      assert.doesNotMatch(schema.content[0].text, /advertises http_script_scoped_mime/);
      assert.equal((await save(actions, {id:'7', enabled:false})).isError, undefined);
      assert.equal(calls.at(-1).method,'PUT');
      assert.equal(calls.at(-1).body.enabled_only,true);
      assert.equal(calls.at(-1).body.http_script_scoped_mime_version,undefined);
      assert.deepEqual(calls.at(-1).body.groups[0].actions,actions);
    });
  }
});

test('reject malformed or misplaced MIME lists locally, before any device call', async t => {
  const calls = mock(t, feature, scopedFeature);
  const max = 'a/' + 'x'.repeat(126);
  const lists = [[], null, undefined, [null], [123], 'text/plain', Array(65).fill('application/octet-stream'),
    ...['text/*','text/plain;charset=utf-8','text/event-stream','application/x-ndjson','application/ndjson',
      'application/json-seq','multipart/mixed','application/grpc','application/grpc+proto','application/grpc-web',
      'application/K','text/!bad', max + 'a'].map(type => ['application/octet-stream',type])];
  for (const invalid of [
    ...lists.map(body_mime_types => action({...scoped, body_mime_types})),
    action({...scoped,phase:'header'}), action({...scoped,body_mode:'bytes'}), action({...scoped,body_mode:undefined}),
    action(scoped,'websocket_client'), action(scoped,'websocket_server'),
    {...action(scoped),action:'header_mod'}, {...action(),body_mime_types:['text/plain']},
  ]) assert.equal((await save([invalid])).isError,true);
  assert.equal((await save([action()],{body_mime_types:['text/plain']})).isError,true);
  assert.deepEqual(calls,[]);
  assert.equal((await save([action({...scoped,body_mime_types:Array(64).fill(max)})])).isError,undefined);
  assert.deepEqual(JSON.parse(calls.at(-1).body.groups[0].actions[0].config).body_mime_types, [max]);
});

test('a scoped declaration without the byte capability fails closed', async t => {
  const calls = mock(t, null, scopedFeature);
  assert.equal((await save([action(scoped)])).isError, true);
  assert.deepEqual(calls.map(call => call.method), ['GET']);
});

test('byte actions survive create and update with one device check per mutation', async t => {
  const calls = mock(t);
  const actions = [action(bytes,'request'), {...action({...bytes, script_id:'7'}),order:1}, {...action({script_id:7}),order:2}];
  for (const metadata of [{}, {id:'9007199254740993'}]) {
    assert.equal((await save(actions,metadata)).isError, undefined);
    assert.equal(calls.at(-2).path, '/api/rewrite/capabilities');
    const sent = calls.at(-1);
    assert.equal(sent.path, '/api/rewrite');
    assert.equal(sent.body.rule.id, metadata.id);
    assert.equal(sent.body.rule.schema_version, undefined);
    assert.deepEqual(sent.body.groups[0].actions, actions);
  }
  assert.deepEqual(calls.map(c => c.method), ['GET','POST','GET','PUT']);
  const schema = await tools.get('get_rewrite_schema')({});
  assert.match(schema.content[0].text, /advertises http_script_binary_body version 1/);
  assert.match(schema.content[0].text, /ctx.response.bodyBytes/);
});

test('missing or partial capabilities block writes including disabled bindings and new disabled policies', async t => {
  for (const change of [null, {supported:false}, {version:0}, {modes:['text']}, {input:'bodyBase64'},
    {outputs:['text']}, {scopes:['response']}, {portable_schema_version:6}, new Error('404')]) {
    await t.test(String(JSON.stringify(change)), async sub => {
      const calls = mock(sub, change && !(change instanceof Error) ? {...feature,...change} : change);
      for (const meta of [{}, {id:'42'}, {enabled:false}]) {
        const result = await save([{...action(),enabled:false}],meta);
        assert.equal(result.isError,true);
        assert.equal(JSON.parse(result.content[0].text).persisted,false);
        assert.match(result.content[0].text,/HTTP script byte/);
      }
      assert.ok(calls.every(c => c.method === 'GET'));
      const schema = await tools.get('get_rewrite_schema')({});
      assert.doesNotMatch(schema.content[0].text, /advertises http_script_binary_body/);
    });
  }
});

test('invalid binary contracts are rejected locally before any network operation', async t => {
  const calls = mock(t);
  for (const invalid of [
    action({script_id:7, body_mode:'bytes'}), action({...bytes,phase:'header'}),
    action({...bytes,body_mode:'encoded_bytes'}), action({...bytes,body_mode:null}), action({...bytes,body_mode:'text'}),
    action({...bytes,script_id:0}), action({...bytes,script_id:'9223372036854775808'}),
    action(bytes,'websocket_client'), action(bytes,'websocket_server'), {...action(),action:'body_replace'},
    {...action(),config:bytes}, {...action(),body_mode:'bytes'},
  ]) assert.equal((await save([action(),invalid])).isError,true);
  assert.deepEqual(calls,[]);
});

test('without byte support an existing policy can only be disabled, with no companion remote changes', async t => {
  const calls = mock(t, new Error('unavailable'));
  const request = input([action()],{id:'42',enabled:false});
  assert.equal((await tools.get('upsert_rewrite_rule')({...request,remote_scripts_json:'[{}]'})).isError,true);
  const result = await tools.get('upsert_rewrite_rule')(request);
  assert.equal(result.isError,undefined);
  const reported = JSON.parse(result.content[0].text);
  assert.equal(reported.enabled_only,true);
  assert.match(reported.message,/No other edits were saved/);
  assert.deepEqual(calls.map(c => c.method), ['GET','GET','PUT']);
  assert.equal(calls.at(-1).body.enabled_only,true);
  assert.equal(calls.at(-1).body.rule.enabled,false);
  assert.deepEqual(calls.at(-1).body.groups,JSON.parse(request.groups_json));
});

test('legacy text, header and WebSocket scripts remain unchanged and do not probe', async t => {
  const calls = mock(t, new Error('unavailable'));
  for (const a of [action({script_id:7}),action({script_id:'7',phase:'body'}),
    action({script_id:7,phase:'header'}),action({script_id:7},'websocket_client')]) {
    assert.equal((await save([a])).isError, undefined);
    assert.deepEqual(calls.at(-1).body.groups[0].actions,[a]);
  }
  assert.ok(calls.every(c => c.method === 'POST'));
});

test('a capable device accepts edits to a disabled policy, including pending remote bindings', async t => {
  const calls = mock(t);
  const request = input([action({...bytes,script_id:'9007199254740991'})],{id:'42',enabled:false});
  const drafts = [{temporary_id:'9007199254740991',name:'New revision',token:'fixture'}];
  const result = await tools.get('upsert_rewrite_rule')({...request,remote_scripts_json:JSON.stringify(drafts)});
  assert.equal(result.isError,undefined);
  assert.deepEqual(calls.map(c => c.method), ['GET','PUT']);
  assert.equal(calls.at(-1).body.enabled_only,undefined);
  assert.deepEqual(calls.at(-1).body.groups,JSON.parse(request.groups_json));
  assert.deepEqual(calls.at(-1).body.remote_scripts,drafts);
});

test('an old device gets the same toggle-only update with no downgrade to text', async t => {
  const calls = mock(t, null);
  const result = await save([action()],{id:'42',enabled:false});
  assert.deepEqual(calls.map(c => c.method), ['GET','PUT']);
  assert.equal(JSON.parse(result.content[0].text).enabled_only,true);
  assert.deepEqual(calls.at(-1).body.groups[0].actions,[action()]);
});
