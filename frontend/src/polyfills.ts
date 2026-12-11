// Mesh's wallet and transaction code reach for Node's globals. Loaded first by
// main.tsx, before any chunk that signs.
import { Buffer } from "buffer";
import process from "process";

globalThis.Buffer = Buffer;
globalThis.process = process;
