// A stand-in for off-chain/dist/node.js.
export async function faucet() {
  return "00".repeat(32);
}

export async function openFaucet() {
  return {
    address: "addr_test1faucet",
    balance: async () => ({ lovelace: 0n, usdc: 0n }),
    send: async () => "00".repeat(32),
  };
}
