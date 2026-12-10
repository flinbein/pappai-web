import schemas from '../../src/panel/system-input-schemas.json' with {type:'json'};

const text = {type:'string'};
const empty = {type:'object', additionalProperties:false};
const object = properties => ({type:'object', properties, required:Object.keys(properties)});
const array = items => ({type:'array', items});
const optional = (properties, required) => ({type:'object',properties,required});
const permissions = schemas.permissions;
const sessionName = {type:'string',minLength:1,maxLength:4096};
const session = object({session:sessionName});
const accepted = object({accepted:{const:true}});
const scopedEvent = description => event(description, session);

const method = (description, input = empty, output = {}, version = '1') =>
  ({type:'method', version, description, schema:{input,output}});
const event = (description, data = {type:'object'}, version = '1') =>
  ({type:'event', version, description, schema:{data}});
const document = (description, version = '1') => ({type:'document',version,description,doc:description});

const node = {
  '$.node':document('Inspect this workspace node.', '3'),
  '$.node.get':method('Read the node identity.', empty, {type:'object',properties:{icon:text}}, '2'),
  '$.node.rename':method('Rename this node.', object({name:text})),
  '$.node.setIcon':method('Set one emoji as this node’s icon, or send null to restore the default.',
    object({icon:{type:['string','null']}}), object({icon:{type:['string','null']}})),
  '$.node.iconChanged':event('The node icon changed.', object({icon:{type:['string','null']}})),
  '$.node.delete':method('Delete this node.', {type:'object',properties:{force:{type:'boolean'}}}),
  '$.node.created':event('A node was created.', {type:'object',properties:{icon:text}}, '3'),
  '$.node.deleted':event('A node was deleted.', {type:'object',properties:{icon:text}}, '2'),
  '$.node.contractChanged':event('The node feature catalog changed.'),
};
const permissionMethods = {
  '$.permissions':document('Review the rules stored on this node.'),
  '$.permissions.get':method('Read permission rules.', empty, object({permissions})),
  '$.permissions.set':method('Replace permission rules.', object({permissions})),
  '$.permissions.changed':event('The permission rules changed.'),
};
const children = {
  '$.children':document('Create and organize child nodes.'),
  '$.children.createTeam':method('Create a TEAM.', object({name:text})),
  '$.children.createUser':method('Create a USER.', {type:'object',properties:{name:text,email:text},required:['name']}),
  '$.children.createApp':method('Create an APP.', object({name:text})),
  '$.children.createProfile':method('Create a PROFILE.', object({name:text})),
  '$.children.move':method('Move a child node.', {type:'object'}),
  '$.children.clone':method('Copy a child node.', {type:'object'}),
};
const lifecycle = {
  '$.lifecycle':document('Start and stop this node.'),
  '$.lifecycle.get':method('Read the current status.'),
  '$.lifecycle.start':method('Start this node.'),
  '$.lifecycle.stop':method('Stop this node.'),
  '$.lifecycle.statusChanged':event('The node status changed.'),
};
const memberships = {
  '$.memberships':document('Review this node’s effective memberships.', '2'),
  '$.memberships.list':method('List the memberships that link this node to teams.', empty,
    array({type:'object',properties:{icon:text}}), '2'),
  '$.memberships.changed':event('An effective membership changed.'),
};
const app = {
  '$.app':document('Manage the APP, its manifest and runner configuration.', '2'),
  '$.app.get':method('Read APP status and settings.'),
  '$.app.restart':method('Restart the APP.'),
  '$.app.restarted':event('The APP restarted.'),
  '$.app.lastIssueChanged':event('The APP issue changed.'),
  '$.app.executors.get':method('Read executor usage.'),
  '$.app.options.get':method('Read the APP options.'),
  '$.app.options.update':method('Update APP options.', {type:'object'}),
  '$.app.manifest.get':method('Read the manifest source.'),
  '$.app.manifest.set':method('Replace the manifest source.', object({source:{type:'object'}})),
  '$.app.manifest.template.list':method('List the available manifest templates.'),
  '$.app.manifest.template.createForm':method('Read a manifest template form.', object({runner:text,template:text})),
  '$.app.manifest.template.generate':method('Generate a manifest from a template.', object({runner:text,template:text,formData:{type:'object'}})),
  '$.app.runnerConfiguration.list':method('List compatible runner configurations.'),
  '$.app.runnerConfiguration.get':method('Read the selected configuration.'),
  '$.app.runnerConfiguration.set':method('Select a runner configuration.', object({runner:text,configuration:text})),
  '$.app.profile.set':method('Select the APP profile.', object({profile:{type:['string','null']}})),
};

const user = {
  '$.user':document('Manage USER settings.'),
  '$.user.createClient':method('Create a CLIENT.', object({name:text})),
  '$.user.env.list':method('List terminal environment variables.'),
  '$.user.env.set':method('Save or remove an environment variable.', object({key:text,value:{type:['string','null']}})),
  '$.user.recovery.email.get':method('Read the recovery email address.'),
  '$.user.recovery.email.set':method('Save or remove the recovery email address.', object({email:{type:['string','null']}})),
};
const profile = {
  '$.profile':document('Configure this execution profile.', '2'),
  '$.profile.scope.get':method('Read the scope selectors.'),
  '$.profile.scope.set':method('Replace the scope selectors.', object({scope:schemas.scope})),
};
const runners = {
  '$.runners':document('Manage workspace runner installations.', '2'),
  '$.runners.list':method('List registered runners.'),
  '$.runners.add':method('Register a runner.', object({name:text,entrypoint:text})),
  '$.runners.restart':method('Restart a runner.', object({name:text,entrypoint:text})),
  '$.runners.delete':method('Delete a runner.', object({name:text})),
};
const agent = {
  'agent.session':document('Work with named conversations in this APP.'),
  'agent.session.list':method('List named conversations.', empty, object({sessions:array(sessionName)})),
  'agent.session.getHistory':method('Read a page of conversation history.',
    optional({session:sessionName,limit:{type:'integer',minimum:1},before:text,after:text},['session']),
    object({messages:array({type:'object'}),hasMoreBefore:{type:'boolean'},hasMoreAfter:{type:'boolean'}})),
  'agent.session.sendMessage':method('Send a message to the selected conversation.', object({session:sessionName,input:text}), {type:'object'}),
  'agent.session.get':method('Read the session ID, start time and storage size.', session, {type:['object','null']}),
  'agent.session.clear':method('Clear the context of this conversation.', session, accepted),
  'agent.session.delete':method('Permanently remove this named conversation.', session, accepted),
  'agent.session.status.get':method('Read the conversation activity.', session, {type:'object'}),
  'agent.session.interrupt':method('Interrupt current work.', session),
  'agent.session.context.get':method('Read the context window usage.', session, {type:'object'}),
  'agent.session.context.compact':method('Compact the session context.', session, {type:'object'}),
  'agent.session.updated':event('The session details changed.'),
  'agent.session.cleared':event('The session was cleared.',object({session:sessionName,sessionId:text})),
  'agent.session.deleted':scopedEvent('The session was deleted.'),
  'agent.session.status.updated':event('The conversation activity changed.'),
  'agent.session.context.updated':event('The conversation context changed.'),
  'agent.session.historyChanged':event('The conversation history changed.'),
};

const base = [node, permissionMethods];
const managed = [...base, lifecycle, memberships];
const catalogs = {
  workspace:[node, children, runners, {'$.workspace':document('Manage this workspace.')}],
  team:[...managed, children, {
    '$.children.createMembership':method('Create a stopped MEMBERSHIP.', optional({target:text,name:text},['target'])),
  }],
  user:[...managed, user],
  client:[...base, lifecycle],
  membership:[...base, lifecycle, {
    '$.membership':document('Inspect the link between a team and its member.'),
    '$.membership.get':method('Read the member targeted by this link.'),
  }],
  profile:[...managed, profile],
  app:[...managed, app],
};

export function catalogFor(entry) {
  if (!entry) return {};
  const sections = catalogs[entry.type];
  if (entry.id === 'release-assistant') return Object.assign({}, ...sections, agent);
  if (entry.id === 'deployments') {
    return Object.assign({}, ...sections, {
      'deployments':document('Inspect deployment activity.'),
      'deployments.list':method('List recent deployments.'),
      'deployments.completed':event('A deployment finished.'),
    });
  }
  return Object.assign({}, ...sections);
}
