import { requireOptionalNativeModule } from 'expo'

export type AddPassResult = 'added' | 'alreadyAdded' | 'cancelled'

type MmWalletNative = {
  canAddPasses(): boolean
  addPassFromUrl(url: string): Promise<AddPassResult>
}

// Null on Android and in older app builds that were made before this module existed.
const native = requireOptionalNativeModule<MmWalletNative>('MmWallet')

export const nativeWallet = native && native.canAddPasses() ? native : null
