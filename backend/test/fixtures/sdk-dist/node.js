// A stand-in for off-chain/dist/node.js.
export async function faucet() {
  return "00".repeat(32);
}
