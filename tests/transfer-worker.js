import {fileTransfers} from '../src/terminal/file-transfers.ts';

self.onconnect = ({ports:[port]}) => {
  port.onmessage = ({data}) => {
    if (!data.command) return;
    const transfer = fileTransfers(data.command, message => port.postMessage(message), () => port.postMessage('Unexpected download fallback'));
    port.postMessage('attached');
    setTimeout(() => {
      transfer.receive({stdinUrl:'/api/streams/1234/stdin'});
      transfer.receive({stdoutUrl:'/api/streams/1234/stdout'});
    }, 300);
  };
  port.start();
};
