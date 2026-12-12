declare module 'mmdb-lib' {
  export class Reader<T = unknown> {
    constructor(buffer: Uint8Array);
    get(ip: string): T | null;
  }
}
