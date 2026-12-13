// Breaks no-circular, with ./cycle-b.
import { b } from "./cycle-b";
export const a = () => b;
