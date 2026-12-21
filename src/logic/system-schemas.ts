// Schemas the panel's form generator uses for settings whose controller schema is open (`{}` in help): permission rules
// (docs/permissions.md) and the APP manifest (docs/apps.md). The controller validates every value itself; these only
// shape the form, so a value they do not describe can still be saved from the JSON view.
const bool = {type: 'boolean'};
const pattern = {type: 'string', minLength: 1};
const selectorPath = {type: 'string', minLength: 1, description: 'A node ID, ~, @ or a path such as ./** (a leading ! excludes)'};
const selector = {anyOf: [bool, selectorPath, {type: 'array', items: {anyOf: [selectorPath, {const: true}]}}]};
const nameRule = {anyOf: [
  bool,
  pattern,
  {type: 'array', items: {anyOf: [pattern, {const: true}]}},
  {type: 'object', additionalProperties: {anyOf: [bool, {type: 'object'}]}, description: 'Name patterns mapped to JSON Schemas of the input'},
]};

export const ruleSchema = {
  type: 'object',
  properties: {
    node: selector,
    deny: bool,
    methods: nameRule,
    events: nameRule,
    readOnly: bool,
    discover: bool,
    checkPermissions: bool,
    lease: {anyOf: [bool, {type: 'object'}]},
    membership: bool,
    network: bool,
    http: bool,
  },
  additionalProperties: false,
};
export const permissionsSchema = {anyOf: [{type: 'null'}, {type: 'array', items: ruleSchema}]};
// The form edits the list of rules; null (unrestricted) has its own button.
export const permissionsLayout = {type: 'array', items: ruleSchema};

const stringMap = {type: 'object', additionalProperties: {type: 'string'}};
const handlerSchema = {
  type: 'object',
  required: ['run'],
  properties: {
    run: {
      type: 'object', required: ['command'],
      properties: {
        command: {type: 'string', minLength: 1, description: 'A literal path'},
        args: {type: 'array', items: {}},
        env: {type: 'object', additionalProperties: {}},
        cwd: {type: 'string'},
        stdin: {},
        stdout: {enum: ['json', 'text']},
        tempFiles: {type: 'object', additionalProperties: {}},
      },
      additionalProperties: false,
    },
    persistent: bool,
    autorun: bool,
    http: bool,
    subscriptions: {type: 'object', additionalProperties: {type: 'object', properties: {node: {}, events: {}}, additionalProperties: false}},
    concurrency: {type: 'integer', minimum: 1},
    queue: {type: 'integer', minimum: 0},
    timeoutMs: {anyOf: [{type: 'integer', minimum: 1}, {type: 'null'}]},
    onFailure: {enum: ['error']},
    inheritEnv: {anyOf: [bool, {type: 'array', items: {type: 'string'}}]},
  },
  additionalProperties: false,
};
const featureSchema = {
  type: 'object',
  required: ['type'],
  properties: {
    type: {enum: ['method', 'event']},
    handler: {type: 'string'},
    description: {type: 'string'},
    readOnly: bool,
    schema: {type: 'object', properties: {input: {}, result: {}, data: {}}, additionalProperties: false},
    streams: {type: 'object', properties: {stdin: {enum: ['optional', 'required']}, stdout: {enum: ['optional', 'required']},
      terminal: {enum: ['optional', 'required']}}, additionalProperties: false},
    timeoutMs: {anyOf: [{type: 'integer', minimum: 1}, {type: 'null'}]},
  },
  additionalProperties: false,
};
export const manifestSchema = {
  type: 'object',
  properties: {
    handlers: {type: 'object', additionalProperties: handlerSchema},
    features: {type: 'object', additionalProperties: featureSchema},
  },
  additionalProperties: false,
};
export const emptyManifest = {handlers: {}, features: {}};
export { stringMap };
