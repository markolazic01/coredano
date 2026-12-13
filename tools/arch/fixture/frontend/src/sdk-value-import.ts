// Breaks frontend-sdk-types-only: a value import of the SDK outside lib/tx/sdk.ts.
import { sdk } from "../../off-chain/src/index";
export const x = sdk;
