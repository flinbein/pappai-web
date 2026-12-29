import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {TerminalHub} from '../src/terminal/hub.ts';

async function until(read) {
  for (let i = 0; i < 700; i++) {
    const result = read();
    if (result) return result;
    await delay(3);
  }
  assert.fail('Timed out');
}
class Socket {
  readyState = 0; bufferedAmount = 0; frames = []; bytes = [];
  send(data) { if (typeof data === 'string') this.frames.push(JSON.parse(data)); else this.bytes.push(Buffer.from(data)); }
  open() { this.readyState = 1; this.onopen(); }
  frame(message) { this.onmessage({data:JSON.stringify(message)}); }
  close() { this.readyState = 3; this.onclose?.(); }
}
// Two pages show the terminal that the first one opened.
function setup(t, command = {argv:[],env:{}}) {
  const terminals = [], streams = [];
  const make = list => () => { const socket = new Socket(); list.push(socket); return socket; };
  const hub = new TerminalHub({account:'a',identity:'u'}, make(terminals), undefined, make(streams));
  t.after(() => hub.dispose());
  const page = () => {
    const messages = [];
    const port = {postMessage(message) {
      messages.push(message);
      if (message.type === 'terminal.registry') queueMicrotask(() => send('registryAck',{seq:message.seq}));
    }};
    const send = (type, fields) => hub.receive(port,{type:'terminal.'+type,id:1,...fields});
    hub.attach(port);
    return {send, downloads:() => messages.filter(m => m.type === 'terminal.download'),
      transfers:() => messages.findLast(m => m.type === 'terminal.registry')?.entries[0]?.transfers};
  };
  const a = page(), b = page();
  a.send('launch',{requestId:'r',command,theme:'Pappai',sandbox:true});
  terminals[0].open();
  return {a, b, terminals, streams, socket:terminals[0]};
}
const answers = socket => socket.frames.filter(frame => frame.transferFiles || frame.transferCancel);

test('a download goes to the first page that takes it', async t => {
  const {a,b,socket} = setup(t);
  socket.frame({transfer:{id:'d1',kind:'download',name:'a.zip',size:10}});
  const waiting = [{id:'d1',kind:'download',state:'waiting',bytes:0,name:'a.zip',size:10}];
  await until(() => a.transfers() && b.transfers());
  assert.deepEqual(a.transfers(),waiting);
  assert.deepEqual(b.transfers(),waiting);
  b.send('transferDownload',{transfer:'d1'});
  a.send('transferDownload',{transfer:'d1'});
  assert.deepEqual(b.downloads(),[{type:'terminal.download',url:'/api/transfers/d1',name:'a.zip'}]);
  assert.deepEqual(a.downloads(),[]);
  socket.frame({transferProgress:{id:'d1',bytes:4}});
  await until(() => a.transfers()?.[0].bytes === 4);
  assert.equal(a.transfers()[0].state,'running');
  socket.frame({transferEnd:{id:'d1'}});
  await until(() => !a.transfers() && !b.transfers());
});

test('an upload sends the chosen files one by one when asked', async t => {
  const {a,b,socket,streams} = setup(t);
  socket.frame({transfer:{id:'u1',kind:'upload',prompt:'upload -d',multiple:true}});
  await until(() => b.transfers());
  const big = Buffer.alloc(600_000,7);
  b.send('transferUpload',{transfer:'u1',files:[new File([big],'big'),new File(['two'],'2')]});
  a.send('transferUpload',{transfer:'u1',files:[new File(['late'],'late')]});
  assert.deepEqual(answers(socket),[{transferFiles:{id:'u1',files:[{name:'big',size:600_000},{name:'2',size:3}]}}]);
  assert.equal(streams.length,0,'nothing is sent before the program asks');
  socket.frame({transferSend:{id:'u1',index:0,key:'k0'}});
  streams[0].open();
  await until(() => streams[0].readyState === 3);
  assert.deepEqual(streams[0].frames,[{stream:{key:'k0',channel:'browser'}}]);
  assert.ok(Buffer.concat(streams[0].bytes).equals(big));
  socket.frame({transferSend:{id:'u1',index:1,key:'k1'}});
  streams[1].open();
  await until(() => streams[1].readyState === 3);
  assert.equal(Buffer.concat(streams[1].bytes).toString(),'two');
});

test('one file is taken unless the command asks for several; a cancel and the end of the terminal stop transfers', async t => {
  const {a,b,socket,streams} = setup(t);
  for (const id of ['u1','u2']) socket.frame({transfer:{id,kind:'upload',prompt:'p'}});
  a.send('transferUpload',{transfer:'u1',files:[new File(['1'],'1'),new File(['2'],'2')]});
  a.send('transferUpload',{transfer:'u1',files:[]});
  assert.deepEqual(answers(socket),[]);
  b.send('transferCancel',{transfer:'u1'});
  assert.deepEqual(answers(socket),[{transferCancel:{id:'u1'}}]);
  socket.frame({transferEnd:{id:'u1'}});
  a.send('transferUpload',{transfer:'u2',files:[new File(['1'],'1')]});
  socket.frame({transferSend:{id:'u2',index:0,key:'k'}});
  socket.frame({exit:{exitCode:0,signal:null}});
  assert.equal(streams[0].readyState,3);
  await until(() => !a.transfers());
});

test('a dropped file answers its own ID once', async t => {
  const {a,socket,terminals} = setup(t,{argv:[],env:{},typed:'upload --id abc | x ',offer:{id:'abc',file:new File(['data'],'d.txt')}});
  const ask = (target,id,fileId) => target.frame({transfer:{id,kind:'upload',prompt:'upload',fileId}});
  ask(socket,'u1','other');
  ask(socket,'u2','abc');
  await until(() => answers(socket).length);
  assert.deepEqual(answers(socket),[{transferFiles:{id:'u2',files:[{name:'d.txt',size:4}]}}]);
  await until(() => a.transfers()?.length === 2);
  assert.deepEqual(a.transfers().map(x => [x.id,x.state]),[['u1','waiting'],['u2','running']]);
  a.send('runAgain',{force:true});
  await until(() => terminals.length === 2);
  assert.equal(a.transfers(),undefined);
  terminals[1].open();
  ask(terminals[1],'u3','abc');
  await until(() => a.transfers()?.[0]?.state === 'waiting');
  assert.deepEqual(answers(terminals[1]),[]);
});

test('a request of another node names it and does not take a dropped file', async t => {
  const {a,socket} = setup(t,{argv:[],env:{},offer:{id:'secret',file:new File(['x'],'x.txt')}});
  socket.frame({transfer:{id:'u1',kind:'upload',prompt:'upload',from:'codex',fileId:'secret'}});
  await until(() => a.transfers());
  assert.deepEqual(a.transfers(),[{id:'u1',kind:'upload',state:'waiting',bytes:0,prompt:'upload',from:'codex'}]);
  await delay(20);
  assert.deepEqual(answers(socket),[]);
  socket.frame({transfer:{id:'u2',kind:'upload',prompt:'upload --id secret',fileId:'secret'}});
  await until(() => answers(socket).length);
  assert.equal(answers(socket)[0].transferFiles.id,'u2');
});
