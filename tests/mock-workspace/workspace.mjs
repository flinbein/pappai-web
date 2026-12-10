import {randomUUID} from 'node:crypto';
import {catalogFor} from './catalog.mjs';

export const demoSession = {
  user:'maya',
  browserSession:'mock-workspace',
  canChooseSandbox:true,
  canManageApps:true,
};

const initialNodes = [
  {id:'~', parentId:null, type:'workspace', name:'Workspace'},
  {id:'operations', parentId:'~', type:'team', name:'Operations'},
  {id:'security', parentId:'~', type:'team', name:'Security'},
  {id:'maya', parentId:'operations', type:'user', name:'Maya Chen', status:'working'},
  {id:'maya-laptop', parentId:'maya', type:'client', name:'Maya’s laptop', status:'working'},
  {id:'deployments', parentId:'operations', type:'app', name:'Deployments', status:'working', icon:'🚀'},
  {id:'release-assistant', parentId:'operations', type:'app', name:'Release assistant', status:'working'},
  {id:'release-profile', parentId:'operations', type:'profile', name:'Release tools', status:'working'},
  {id:'incident-response', parentId:'operations', type:'team', name:'Incident response'},
  {id:'reliability', parentId:'operations', type:'team', name:'Reliability'},
  {id:'metrics', parentId:'operations', type:'app', name:'Metrics archive', status:'stopped'},
  {id:'security-maya', parentId:'security', type:'membership', targetId:'maya', name:'Maya Chen', status:'working'},
];
const initialEnv = {
  EDITOR:'vim',
  HOME:'/home/maya',
  LANG:'en_US.UTF-8',
  PAGER:'less',
  PROJECT_ROOT:'/workspace/operations',
  SHELL:'/bin/bash',
  TZ:'Europe/Nicosia',
};
const initialPermissions = {
  operations:[{node:'./**',discover:true,methods:true}],
  security:[],
  maya:[{node:'operations/**',discover:true,methods:true,events:true}, {read:'/workspace/operations/'}],
  'maya-laptop':[],
  'release-profile':[{node:'operations/**',discover:true}],
  deployments:[{node:'release-profile',methods:'deployments.*'}],
  'release-assistant':[{node:'release-profile',discover:true,methods:true}],
};

const initialRunners = [
  {name:'process', enabled:true, available:true, entrypoint:null},
  {name:'codex', enabled:true, available:true, entrypoint:'/opt/runners/codex/run.mjs',
    source:{type:'npm',spec:'@flinbein/pappai-runner-codex'}},
];
const templates = [
  {runner:'process', template:'command', name:'Shell command', type:'form', description:'Run a command in the workspace.'},
];
const newManifest = command => ({default:{
  settings:{persistent:{shell:{command:'sh',args:['-lc',command],autorun:true}}},
}});
const templatesForm = {
  schema:{type:'object',properties:{command:{type:'string'}},required:['command']},
  formData:{command:'echo Ready'},
  elements:[{type:'text',key:'command',label:'Command',required:true}],
};

function chatsForDemo() {
  const startedAt = '2026-12-07T10:42:00.000Z';
  return new Map([
    ['default', {sessionId:randomUUID(),startedAt,sizeBytes:24_576,messages:[
      {id:randomUUID(),role:'user',text:'Summarize what’s ready for the next release.'},
      {id:randomUUID(),role:'assistant',text:'The build and acceptance checks passed. The release notes are ready for review.'},
    ]}],
    ['Release review', {sessionId:randomUUID(),startedAt,sizeBytes:50_176,messages:[
      {id:randomUUID(),role:'assistant',text:'The release checklist has two open items: verify the rollback and review the release notes.'},
    ]}],
    ['Incident follow-up', {sessionId:randomUUID(),startedAt,sizeBytes:12_288,messages:[
      {id:randomUUID(),role:'assistant',text:'The incident timeline is drafted. Add the final mitigation timestamps before sharing it.'},
    ]}],
  ]);
}

function appState(entry) {
  const selected = entry.status !== 'working' ? null : {
    runner:entry.id === 'release-assistant' ? 'codex' : 'process', configuration:'default',
  };
  return {
    profile: entry.id === 'release-assistant' ? 'release-profile' : null,
    lastIssue:null, manifestChanged:false, selected, applied:selected,
    manifest:{manifest:selected ? newManifest('echo Ready') : {}},
    options:entry.id === 'deployments' ? {
      REGION:{declared:true,required:true,secret:false,set:true,invalid:false,type:'string',value:'eu-central'},
    } : {},
  };
}

const createTypes = {
  '$.children.createTeam':'team',
  '$.children.createUser':'user',
  '$.children.createApp':'app',
  '$.children.createProfile':'profile',
  '$.children.createMembership':'membership',
  '$.user.createClient':'client',
};

export function createWorkspace(publish) {
  const nodes = new Map(initialNodes.map(entry => [entry.id,{...entry}]));
  const permissions = new Map(Object.entries(structuredClone(initialPermissions)));
  const variables = new Map([['maya',{...initialEnv}]]);
  const recovery = new Map([['maya','maya@example.test']]);
  const scopes = new Map([['release-profile',['operations/**','security/&']]]);
  const apps = new Map([...nodes.values()].filter(entry => entry.type === 'app').map(entry => [entry.id,appState(entry)]));
  const runners = new Map(initialRunners.map(runner => [runner.name,{...runner}]));
  const chats = chatsForDemo();

  function createNode(parent, type, data) {
    const target = nodes.get(data.target ?? data.targetId);
    const name = data.name ?? target?.name;
    if (typeof name !== 'string' || name.trim().length === 0) throw Error('A name is required.');
    const id = randomUUID();
    const entry = {id, parentId:parent, type, name};
    if (type === 'membership') {
      if (!target) throw Error('The membership target does not exist.');
      entry.targetId = target.id;
      entry.status = 'stopped';
    } else if (['app','client','profile','user'].includes(type)) {
      entry.status = 'stopped';
    }
    if (type === 'app') apps.set(id,appState(entry));
    if (data.email && type === 'user') recovery.set(id,data.email);
    nodes.set(id,entry);
    publish('$.node.created',parent,entry);
    return {id};
  }

  function deleteNode(entry) {
    for (const child of nodes.values()) {
      if (child.parentId === entry.id || child.targetId === entry.id) deleteNode(child);
    }
    nodes.delete(entry.id);
    publish('$.node.deleted', entry.id, {id:entry.id});
    if (entry.type === 'membership' && entry.status === 'working') {
      publish('$.memberships.changed',entry.targetId,{membershipId:entry.id,action:'removed'});
    }
    return {warnings:[]};
  }

  function getHistory(data) {
    const history = chats.get(data.session)?.messages ?? [];
    const cursor = data.before ?? data.after;
    const anchor = history.findIndex(message => message.id === cursor);
    const limit = data.limit ?? 20;
    const end = data.before && anchor !== -1 ? anchor : history.length;
    const start = data.after && anchor !== -1 ? anchor + 1 : Math.max(0, end - limit);
    const messages = history.slice(start, Math.min(end,start + limit));
    return {messages, hasMoreBefore:start > 0, hasMoreAfter:start + messages.length < history.length};
  }

  const measurement = ({sessionId,startedAt,sizeBytes}) => ({sessionId,startedAt,sizeBytes});
  const context = (usedTokens = 2416) => ({usedTokens,windowTokens:128000,ratio:usedTokens / 128000});

  function agentCall(id, method, data) {
    const chat = chats.get(data.session);
    switch (method) {
      case 'agent.session.list': return {sessions:[...chats.keys()]};
      case 'agent.session.getHistory': return getHistory(data);
      case 'agent.session.status.get': return {status:'idle'};
      case 'agent.session.get': return chat?.sessionId ? measurement(chat) : null;
      case 'agent.session.context.get': return chat?.sessionId ? context(chat.usedTokens ?? 2416) : null;
      case 'agent.session.context.compact': {
        if (!chat) throw Error('No such session.');
        const previous = context(chat.usedTokens ?? 2416);
        chat.usedTokens = Math.min(previous.usedTokens,1024);
        publish('agent.session.context.updated',id,{session:data.session,previous,current:context(chat.usedTokens)});
        return {accepted:true};
      }
      case 'agent.session.interrupt': return {};
      case 'agent.session.clear': {
        if (!chat) throw Error('No such session.');
        const previous = chat.sessionId ? measurement(chat) : null;
        chat.sessionId = null;
        chat.startedAt = null;
        chat.sizeBytes = 0;
        chat.usedTokens = 0;
        chat.messages = [];
        if (previous) {
          publish('agent.session.cleared',id,{session:data.session,sessionId:previous.sessionId});
          publish('agent.session.updated',id,{session:data.session,previous,current:null});
        }
        return {accepted:true};
      }
      case 'agent.session.delete':
        if (!chats.delete(data.session)) throw Error('No such session.');
        publish('agent.session.deleted',id,{session:data.session});
        return {accepted:true};
      case 'agent.session.sendMessage': {
        const value = chat ?? {sessionId:null,startedAt:null,sizeBytes:0,messages:[]};
        const messageId = randomUUID();
        value.sessionId ??= randomUUID();
        value.startedAt ??= new Date().toISOString();
        value.sizeBytes += Buffer.byteLength(data.input);
        value.usedTokens = (value.usedTokens ?? 2416) + Math.max(1,Math.ceil(data.input.length / 4));
        value.messages.push({id:messageId,role:'user',text:data.input},
          {id:randomUUID(),role:'assistant',text:'The demo assistant received your message.'});
        chats.set(data.session,value);
        publish('agent.session.historyChanged',id,{session:data.session});
        return {accepted:true,messageId};
      }
    }
  }

  function call({node:id, method, data = {}}) {
    const entry = nodes.get(id);
    if (catalogFor(entry)[method]?.type !== 'method') throw Error('Unknown node method: ' + method);
    if (method.startsWith('agent.session.')) return agentCall(id,method,data);
    const type = createTypes[method];
    if (type) return createNode(id,type,data);
    const app = apps.get(id);
    switch (method) {
      case '$.node.get': return entry;
      case '$.node.rename':
        entry.name = data.name;
        publish('$.node.nameChanged',id,{name:entry.name});
        return {};
      case '$.node.setIcon': {
        const icon = typeof data.icon === 'string' ? data.icon.trim() : data.icon;
        if (icon !== null && (typeof icon !== 'string' || !/^\p{RGI_Emoji}$/v.test(icon))) {
          throw Error('Enter one emoji.');
        }
        if ((entry.icon ?? null) !== icon) {
          if (icon === null) delete entry.icon;
          else entry.icon = icon;
          publish('$.node.iconChanged',id,{icon});
        }
        return {icon};
      }
      case '$.node.delete': return deleteNode(entry);
      case '$.children.move': {
        const source = nodes.get(data.source);
        source.parentId = data.target;
        publish('$.node.moved',source.id,{parentId:source.parentId});
        return {};
      }
      case '$.children.clone': {
        const source = nodes.get(data.source);
        return createNode(data.target,source.type,{name:source.name,targetId:source.targetId});
      }
      case '$.lifecycle.get': return {status:entry.status};
      case '$.lifecycle.start':
      case '$.lifecycle.stop': {
        const previous = entry.status;
        entry.status = method.endsWith('.start') ? 'working' : 'stopped';
        publish('$.lifecycle.statusChanged',id,{status:entry.status});
        if (entry.type === 'membership' && previous !== entry.status) {
          publish('$.memberships.changed',entry.targetId,{membershipId:id,action:entry.status === 'working' ? 'added' : 'removed'});
        }
        return {};
      }
      case '$.memberships.list': return [...nodes.values()]
        .filter(row => row.type === 'membership' && row.targetId === id && row.status === 'working')
        .map(({id,parentId,type,name,status,icon}) => ({id,parentId,type,name,status,icon}));
      case '$.membership.get': return {targetId:entry.targetId};
      case '$.permissions.get': return {permissions:permissions.get(id) ?? null};
      case '$.permissions.set':
        permissions.set(id,data.permissions);
        publish('$.permissions.changed',id,{});
        return {};
      case '$.user.env.list': return {env:variables.get(id) ?? {}};
      case '$.user.env.set': {
        const env = {...variables.get(id)};
        if (data.value === null) delete env[data.key];
        else Object.defineProperty(env,data.key,{value:data.value,enumerable:true});
        variables.set(id,env);
        return {};
      }
      case '$.user.recovery.email.get': return {email:recovery.get(id) ?? null};
      case '$.user.recovery.email.set': recovery.set(id,data.email); return {};
      case '$.profile.scope.get': return {scope:scopes.get(id) ?? []};
      case '$.profile.scope.set': scopes.set(id,data.scope); return {};
      case '$.runners.list': return [...runners.values()];
      case '$.runners.add':
      case '$.runners.restart':
        runners.set(data.name,{name:data.name,enabled:true,available:true,entrypoint:data.entrypoint});
        return {};
      case '$.runners.delete': runners.delete(data.name); return {};
      case '$.app.get': {
        const {profile,lastIssue,manifestChanged,selected,applied} = app;
        return {profile,lastIssue,manifestChanged,selected,applied};
      }
      case '$.app.restart':
        app.applied = app.selected;
        publish('$.app.restarted',id,{});
        return {};
      case '$.app.executors.get':
        return {snapshot:entry.status === 'working' ? (id === 'deployments'
          ? {active:2,slots:{busy:1,limit:4},queue:{pending:0,limit:100}}
          : {active:0}) : null};
      case '$.app.options.get': return {options:app.options};
      case '$.app.options.update':
        for (const [key,value] of Object.entries(data.set ?? {})) {
          app.options[key] = {...app.options[key],value,set:true,invalid:false};
        }
        for (const key of data.remove ?? []) {
          if (app.options[key]) app.options[key] = {...app.options[key],value:undefined,set:false};
        }
        return {};
      case '$.app.manifest.get': return app.manifest;
      case '$.app.manifest.set': app.manifest = data.source; return {};
      case '$.app.manifest.template.list': return templates;
      case '$.app.manifest.template.createForm': return templatesForm;
      case '$.app.manifest.template.generate': return newManifest(data.formData.command);
      case '$.app.runnerConfiguration.list':
        return {pairs:[...runners.keys()].flatMap(runner =>
          Object.keys(app.manifest.manifest ?? {}).map(configuration => ({runner,configuration})))};
      case '$.app.runnerConfiguration.get': return {selected:app.selected};
      case '$.app.runnerConfiguration.set':
        app.selected = {runner:data.runner,configuration:data.configuration};
        return {};
      case '$.app.profile.set': app.profile = data.profile; return {};
      case 'deployments.list': return [{environment:'staging',version:'1.12.0',status:'succeeded'}];
      default: throw Error('No mock behavior for ' + method);
    }
  }

  return {
    discover:() => [...nodes.values()],
    help({node,features,description=true,doc=false,schema=false}) {
      const catalog = catalogFor(nodes.get(node));
      const filters = Array.isArray(features) ? features : typeof features === 'string' ? [features] : null;
      return Object.fromEntries(Object.entries(catalog).flatMap(([name, entry]) => {
        if (filters && !filters.some(filter => filter === name || filter.endsWith('.**') && name.startsWith(filter.slice(0,-2)))) return [];
        const {description:summary, doc:manual, schema:shape, ...reference} = entry;
        return [[name, {...reference, ...(description && {description:summary}),
          ...(doc && manual && {doc:manual}), ...(schema && shape && {schema:shape})}]];
      }));
    },
    call,
  };
}
