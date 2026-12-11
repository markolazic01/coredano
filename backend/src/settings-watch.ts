// The live protocol Settings, read from the chain (LC-15). Only `paused` is served:
// the deployment file already carries the bounds the frontend needs.
import type { ChainReader, ChainUtxo } from "./chain/types.js";
import type { Deployment } from "./deployment.js";
import type { JobOutcome } from "./jobs.js";

export type DecodeSettings = (
  utxo: ChainUtxo,
  deployment: Deployment,
) => { paused: boolean } | null;

export class SettingsWatch {
  #paused: boolean | null = null;

  constructor(
    private readonly chain: Pick<ChainReader, "scriptUtxos">,
    private readonly deployment: () => Deployment | null,
    private readonly decode: DecodeSettings,
  ) {}

  /** true or false once the Settings UTxO was read; null before, or when it can't be found. */
  paused(): boolean | null {
    return this.#paused;
  }

  /** One read of the Settings UTxO; "empty" (retried sooner) when none or several decode. */
  async refresh(): Promise<JobOutcome> {
    const deployment = this.deployment();
    if (deployment === null) {
      this.#paused = null;
      return "empty";
    }
    const utxos = await this.chain.scriptUtxos(deployment.settings.policyId, []);
    const found = utxos.flatMap((u) => {
      const settings = this.decode(u, deployment);
      return settings === null ? [] : [settings];
    });
    const [only] = found;
    this.#paused = found.length === 1 && only !== undefined ? only.paused : null;
    return this.#paused === null ? "empty" : "ok";
  }
}
