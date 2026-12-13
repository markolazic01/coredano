// Breaks frontend-sdk-lazy-load: a static import of the SDK where it must load lazily.
import { sdk } from "../../../../off-chain/src/index";
export const x = sdk;
