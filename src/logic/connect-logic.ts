// The consent page names the redirect host, the one part of a client that can be trusted.
export const hostLabel = (host: string) => ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host) ? 'an application on this computer' : host;
