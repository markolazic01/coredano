// UTxOs of an address from a Blockfrost-compatible API (the Yaci devnet's,
// docs/stage1/CARDANO.md). Used only by the devnet demo wallets.
import type { UTxO } from "@meshsdk/common";
import { z } from "zod";

const PAGE_SIZE = 100;

const blockfrostUtxo = z.object({
  tx_hash: z.string(),
  output_index: z.number().int(),
  address: z.string(),
  amount: z.array(z.object({ unit: z.string(), quantity: z.string() })),
  data_hash: z.string().nullish(),
  inline_datum: z.string().nullish(),
  reference_script_hash: z.string().nullish(),
});

type FetchFn = (input: string) => Promise<Response>;

function toUtxo(u: z.output<typeof blockfrostUtxo>): UTxO {
  return {
    input: { txHash: u.tx_hash, outputIndex: u.output_index },
    output: {
      address: u.address,
      amount: u.amount,
      ...(u.data_hash ? { dataHash: u.data_hash } : {}),
      ...(u.inline_datum ? { plutusData: u.inline_datum } : {}),
      ...(u.reference_script_hash
        ? { scriptHash: u.reference_script_hash }
        : {}),
    },
  };
}

export function blockfrostUtxoFetcher(
  baseUrl: string,
  fetchFn: FetchFn = (i) => fetch(i),
) {
  const base = baseUrl.replace(/\/+$/, "");
  return async (address: string): Promise<UTxO[]> => {
    const all: UTxO[] = [];
    for (let page = 1; ; page++) {
      const res = await fetchFn(
        `${base}/addresses/${encodeURIComponent(address)}/utxos?count=${String(PAGE_SIZE)}&page=${String(page)}`,
      );
      // Blockfrost answers 404 for an address that has never been used.
      if (res.status === 404) return all;
      if (!res.ok)
        throw new Error(`UTxO query failed: HTTP ${String(res.status)}`);
      const rows = z.array(blockfrostUtxo).parse(await res.json());
      all.push(...rows.map(toUtxo));
      if (rows.length < PAGE_SIZE) return all;
    }
  };
}
