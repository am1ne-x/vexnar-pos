import { create } from 'zustand'

interface ConnectionState {
  isConnected: boolean
  host: string
  latencyMs?: number
  alertCount: number
  setConnection: (v: boolean, latencyMs?: number) => void
  setHost: (host: string) => void
  setAlertCount: (n: number) => void
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  isConnected: true,
  host: '127.0.0.1',
  latencyMs: undefined,
  alertCount: 0,
  setConnection: (isConnected, latencyMs) => set({ isConnected, latencyMs }),
  setHost: (host) => set({ host }),
  setAlertCount: (alertCount) => set({ alertCount }),
}))
