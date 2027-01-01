// Pure TypeScript WebUSB ADB transport + Sync v1 + legacy shell client.
//
// Zero external dependencies. Designed specifically for Sony MT8590 Walkman
// devices running Android 5.0 stock/diag adbd or musicOS adbd:
//   - Protocol version 0x01000000 (byte-sum data checksums)
//   - Negotiated maxPayload (typically 4096 bytes on Android 5.0 adbd)
//   - Explicit USB Zero-Length Packet (ZLP) on OUT payloads aligned to wMaxPacketSize
//   - Legacy `shell:` service with unique exit-code sentinel (Android 5.0 lacks shell,v2/exec)
//   - Streaming ADB Sync v1 (`RECV` / `SEND`) with OKAY-gated backpressure (constant RAM)

export const ADB_CLASS = 0xff
export const ADB_SUBCLASS = 0x42
export const ADB_PROTOCOL = 0x01

export const A_SYNC = 0x434e5953 // "SYNC"
export const A_CNXN = 0x4e584e43 // "CNXN"
export const A_OPEN = 0x4e45504f // "OPEN"
export const A_OKAY = 0x59414b4f // "OKAY"
export const A_CLSE = 0x45534c43 // "CLSE"
export const A_WRTE = 0x45545257 // "WRTE"
export const A_AUTH = 0x48545541 // "AUTH"

const ADB_VERSION_V1 = 0x01000000
const ADB_MAX_PAYLOAD_REQUEST = 256 * 1024
const SYNC_MAX_DATA = 64 * 1024
const STREAM_HIGH_WATER_BYTES = 512 * 1024

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8', { fatal: false })

// Minimal WebUSB interfaces so we do not require @types/w3c-web-usb.
export interface UsbEndpointLike {
  endpointNumber: number
  direction: 'in' | 'out'
  type: 'bulk' | 'interrupt' | 'isochronous'
  packetSize: number
}

export interface UsbAlternateLike {
  alternateSetting: number
  interfaceClass: number
  interfaceSubclass: number
  interfaceProtocol: number
  endpoints: readonly UsbEndpointLike[]
}

export interface UsbInterfaceLike {
  interfaceNumber: number
  alternates: readonly UsbAlternateLike[]
}

export interface UsbConfigurationLike {
  configurationValue: number
  interfaces: readonly UsbInterfaceLike[]
}

export interface UsbInTransferResultLike {
  status: 'ok' | 'stall' | 'babble'
  data?: DataView
}

export interface UsbOutTransferResultLike {
  status: 'ok' | 'stall' | 'babble'
  bytesWritten: number
}

export interface UsbDeviceLike {
  vendorId: number
  productId: number
  productName?: string
  manufacturerName?: string
  serialNumber?: string
  opened: boolean
  configuration?: UsbConfigurationLike | null
  configurations: readonly UsbConfigurationLike[]
  open(): Promise<void>
  close(): Promise<void>
  selectConfiguration(configurationValue: number): Promise<void>
  claimInterface(interfaceNumber: number): Promise<void>
  selectAlternateInterface?(interfaceNumber: number, alternateSetting: number): Promise<void>
  releaseInterface(interfaceNumber: number): Promise<void>
  clearHalt?(direction: 'in' | 'out', endpointNumber: number): Promise<void>
  transferIn(endpointNumber: number, length: number): Promise<UsbInTransferResultLike>
  transferOut(
    endpointNumber: number,
    data: BufferSource
  ): Promise<UsbOutTransferResultLike>
}

interface NavigatorWithUsb extends Navigator {
  usb?: {
    requestDevice(options: {
      filters: Array<{
        vendorId?: number
        productId?: number
        classCode?: number
        subclassCode?: number
        protocolCode?: number
      }>
    }): Promise<UsbDeviceLike>
    getDevices(): Promise<UsbDeviceLike[]>
    addEventListener?(type: string, listener: (ev: { device: UsbDeviceLike }) => void): void
    removeEventListener?(type: string, listener: (ev: { device: UsbDeviceLike }) => void): void
  }
}

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as NavigatorWithUsb).usb)
}

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function'
  )
}

export async function requestWalkmanAdbDevice(): Promise<UsbDeviceLike> {
  const usb = (navigator as NavigatorWithUsb).usb
  if (!usb) {
    throw new Error('WebUSB is not supported in this browser. Please use Chrome, Edge, Brave, or Chromium.')
  }
  return usb.requestDevice({
    filters: [
      {
        classCode: ADB_CLASS,
        subclassCode: ADB_SUBCLASS,
        protocolCode: ADB_PROTOCOL,
      },
    ],
  })
}

export interface AdbPacket {
  command: number
  arg0: number
  arg1: number
  dataCrc32: number
  data: Uint8Array
}

export function adbChecksum(data: Uint8Array): number {
  let sum = 0
  for (let i = 0; i < data.byteLength; i++) {
    sum = (sum + data[i]) >>> 0
  }
  return sum
}

export function encodeAdbHeader(
  command: number,
  arg0: number,
  arg1: number,
  data: Uint8Array
): Uint8Array {
  const hdr = new Uint8Array(24)
  const dv = new DataView(hdr.buffer)
  dv.setUint32(0, command >>> 0, true)
  dv.setUint32(4, arg0 >>> 0, true)
  dv.setUint32(8, arg1 >>> 0, true)
  dv.setUint32(12, data.byteLength >>> 0, true)
  dv.setUint32(16, adbChecksum(data) >>> 0, true)
  dv.setUint32(20, (command ^ 0xffffffff) >>> 0, true)
  return hdr
}

function readU32LE(buf: Uint8Array, off: number): number {
  return (
    (buf[off] |
      (buf[off + 1] << 8) |
      (buf[off + 2] << 16) |
      (buf[off + 3] << 24)) >>>
    0
  )
}

function writeU32LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff
  buf[off + 1] = (val >>> 8) & 0xff
  buf[off + 2] = (val >>> 16) & 0xff
  buf[off + 3] = (val >>> 24) & 0xff
}

function ascii4(buf: Uint8Array, off: number): string {
  return String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3])
}

function encodeAscii4(id: string, val: number): Uint8Array {
  const out = new Uint8Array(8)
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i)
  writeU32LE(out, 4, val)
  return out
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (v: T) => void
  reject: (err: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export class AdbStream {
  readonly localId: number
  remoteId = 0
  private readonly conn: AdbUsbConnection
  private readonly chunks: Uint8Array[] = []
  private queuedBytes = 0
  private pendingOkay = false
  private closed = false
  private error: Error | null = null
  private readWaiter: Deferred<Uint8Array | null> | null = null
  private writeAckWaiter: Deferred<void> | null = null

  constructor(conn: AdbUsbConnection, localId: number) {
    this.conn = conn
    this.localId = localId
  }

  /** @internal */
  _onWriteFromDevice(data: Uint8Array): void {
    if (this.closed) return
    if (this.readWaiter) {
      const waiter = this.readWaiter
      this.readWaiter = null
      waiter.resolve(data)
      void this.conn._sendOkay(this.localId, this.remoteId)
      return
    }
    this.chunks.push(data)
    this.queuedBytes += data.byteLength
    if (this.queuedBytes < STREAM_HIGH_WATER_BYTES) {
      void this.conn._sendOkay(this.localId, this.remoteId)
    } else {
      this.pendingOkay = true
    }
  }

  /** @internal */
  _onOkayFromDevice(): void {
    if (this.writeAckWaiter) {
      const waiter = this.writeAckWaiter
      this.writeAckWaiter = null
      waiter.resolve()
    }
  }

  /** @internal */
  _onCloseFromDevice(err?: Error): void {
    if (this.closed) return
    this.closed = true
    if (err && !this.error) this.error = err
    if (this.readWaiter) {
      const waiter = this.readWaiter
      this.readWaiter = null
      if (this.error) waiter.reject(this.error)
      else waiter.resolve(null)
    }
    if (this.writeAckWaiter) {
      const waiter = this.writeAckWaiter
      this.writeAckWaiter = null
      waiter.reject(this.error ?? new Error('ADB stream closed by device'))
    }
  }

  async read(): Promise<Uint8Array | null> {
    if (this.chunks.length > 0) {
      const next = this.chunks.shift()!
      this.queuedBytes -= next.byteLength
      if (this.pendingOkay && this.queuedBytes < STREAM_HIGH_WATER_BYTES && !this.closed) {
        this.pendingOkay = false
        void this.conn._sendOkay(this.localId, this.remoteId)
      }
      return next
    }
    if (this.error) throw this.error
    if (this.closed) return null
    const waiter = createDeferred<Uint8Array | null>()
    this.readWaiter = waiter
    return waiter.promise
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.closed) {
      throw this.error ?? new Error('Cannot write to closed ADB stream')
    }
    const maxChunk = this.conn.maxPayload
    for (let off = 0; off < data.byteLength; off += maxChunk) {
      const slice = data.subarray(off, Math.min(off + maxChunk, data.byteLength))
      const ack = createDeferred<void>()
      this.writeAckWaiter = ack
      await this.conn._sendPacket(A_WRTE, this.localId, this.remoteId, slice)
      await ack.promise
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    const remote = this.remoteId
    this.conn._unregisterStream(this.localId)
    if (remote !== 0) {
      try {
        await this.conn._sendPacket(A_CLSE, this.localId, remote, new Uint8Array(0))
      } catch {
        // ignore transport errors while closing
      }
    }
  }
}

class StreamByteReader {
  private readonly stream: AdbStream
  private buf = new Uint8Array(0)
  private pos = 0

  constructor(stream: AdbStream) {
    this.stream = stream
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (n === 0) return new Uint8Array(0)
    const avail = this.buf.byteLength - this.pos
    if (avail >= n) {
      const out = this.buf.subarray(this.pos, this.pos + n)
      this.pos += n
      if (this.pos === this.buf.byteLength) {
        this.buf = new Uint8Array(0)
        this.pos = 0
      }
      return out
    }
    const out = new Uint8Array(n)
    let filled = 0
    if (avail > 0) {
      out.set(this.buf.subarray(this.pos), 0)
      filled = avail
      this.buf = new Uint8Array(0)
      this.pos = 0
    }
    while (filled < n) {
      const chunk = await this.stream.read()
      if (!chunk) {
        throw new Error(`Unexpected EOF on ADB sync stream (needed ${n} bytes, got ${filled})`)
      }
      const need = n - filled
      if (chunk.byteLength <= need) {
        out.set(chunk, filled)
        filled += chunk.byteLength
      } else {
        out.set(chunk.subarray(0, need), filled)
        this.buf = chunk
        this.pos = need
        filled = n
      }
    }
    return out
  }

  async pipeExact(n: number, onChunk: (chunk: Uint8Array) => Promise<void> | void): Promise<void> {
    let remaining = n
    const avail = this.buf.byteLength - this.pos
    if (avail > 0) {
      const take = Math.min(avail, remaining)
      await onChunk(this.buf.subarray(this.pos, this.pos + take))
      this.pos += take
      remaining -= take
      if (this.pos === this.buf.byteLength) {
        this.buf = new Uint8Array(0)
        this.pos = 0
      }
    }
    while (remaining > 0) {
      const chunk = await this.stream.read()
      if (!chunk) {
        throw new Error(`Unexpected EOF on ADB sync DATA payload (${remaining} bytes missing)`)
      }
      if (chunk.byteLength <= remaining) {
        await onChunk(chunk)
        remaining -= chunk.byteLength
      } else {
        await onChunk(chunk.subarray(0, remaining))
        this.buf = chunk
        this.pos = remaining
        remaining = 0
      }
    }
  }
}

export interface ShellResult {
  stdout: string
  exitCode: number
}

export interface SyncProgress {
  transferredBytes: number
  totalBytes?: number
}

export class AdbUsbConnection {
  readonly device: UsbDeviceLike
  maxPayload = 4096
  banner = ''
  remoteVersion = ADB_VERSION_V1

  private interfaceNumber = -1
  private epIn = -1
  private epOut = -1
  private epInPacketSize = 512
  private epOutPacketSize = 512

  private nextLocalId = 1
  private readonly streams = new Map<number, AdbStream>()
  private readonly pendingOpens = new Map<
    number,
    { stream: AdbStream; deferred: Deferred<AdbStream> }
  >()
  private connectWaiter: Deferred<AdbPacket> | null = null

  private txChain: Promise<void> = Promise.resolve()
  private rxRemainder = new Uint8Array(0)
  private rxRunning = false
  private closed = false
  private disconnectCb: ((err: Error) => void) | null = null

  constructor(device: UsbDeviceLike) {
    this.device = device
  }

  onDisconnect(cb: (err: Error) => void): void {
    this.disconnectCb = cb
  }

  get isOpen(): boolean {
    return !this.closed && this.rxRunning
  }

  private findAdbEndpoint(): {
    configurationValue: number
    interfaceNumber: number
    alternateSetting: number
    epIn: UsbEndpointLike
    epOut: UsbEndpointLike
  } {
    const configs = this.device.configurations
    for (const cfg of configs) {
      for (const iface of cfg.interfaces) {
        for (const alt of iface.alternates) {
          if (
            alt.interfaceClass === ADB_CLASS &&
            alt.interfaceSubclass === ADB_SUBCLASS &&
            alt.interfaceProtocol === ADB_PROTOCOL
          ) {
            const epIn = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk')
            const epOut = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk')
            if (epIn && epOut) {
              return {
                configurationValue: cfg.configurationValue,
                interfaceNumber: iface.interfaceNumber,
                alternateSetting: alt.alternateSetting,
                epIn,
                epOut,
              }
            }
          }
        }
      }
    }
    throw new Error(
      'No ADB USB interface (class 0xFF / subclass 0x42 / protocol 0x01) found on this USB device.'
    )
  }

  async connect(timeoutMs = 8000): Promise<string> {
    if (!this.device.opened) {
      await this.device.open()
    }
    const found = this.findAdbEndpoint()
    if (
      !this.device.configuration ||
      this.device.configuration.configurationValue !== found.configurationValue
    ) {
      await this.device.selectConfiguration(found.configurationValue)
    }
    await this.device.claimInterface(found.interfaceNumber)
    if (found.alternateSetting !== 0 && this.device.selectAlternateInterface) {
      await this.device.selectAlternateInterface(found.interfaceNumber, found.alternateSetting)
    }

    this.interfaceNumber = found.interfaceNumber
    this.epIn = found.epIn.endpointNumber
    this.epOut = found.epOut.endpointNumber
    this.epInPacketSize = found.epIn.packetSize || 512
    this.epOutPacketSize = found.epOut.packetSize || 512

    // Best-effort clear any stale halt conditions from an earlier interrupted session.
    if (this.device.clearHalt) {
      try {
        await this.device.clearHalt('in', this.epIn)
      } catch {
        // ignore if not halted
      }
      try {
        await this.device.clearHalt('out', this.epOut)
      } catch {
        // ignore if not halted
      }
    }

    this.closed = false
    this.rxRemainder = new Uint8Array(0)
    this.rxRunning = true
    void this.rxLoop()

    const cnxnWaiter = createDeferred<AdbPacket>()
    this.connectWaiter = cnxnWaiter

    const identity = textEncoder.encode('host::\0')
    await this._sendPacket(A_CNXN, ADB_VERSION_V1, ADB_MAX_PAYLOAD_REQUEST, identity)

    const timer = setTimeout(() => {
      if (this.connectWaiter === cnxnWaiter) {
        this.connectWaiter = null
        cnxnWaiter.reject(
          new Error(
            'Timed out waiting for ADB CNXN handshake. Make sure no local adb server is holding the device (run "adb kill-server") and reconnect USB.'
          )
        )
      }
    }, timeoutMs)

    try {
      const resp = await cnxnWaiter.promise
      clearTimeout(timer)
      if (resp.command === A_AUTH) {
        throw new Error(
          'Device requested RSA ADB authentication (ro.adb.secure=1). Walkman stock diag mode and musicOS adbd should allow unauthenticated root ADB.'
        )
      }
      this.remoteVersion = resp.arg0 || ADB_VERSION_V1
      this.maxPayload = Math.max(4096, Math.min(ADB_MAX_PAYLOAD_REQUEST, resp.arg1 || 4096))
      this.banner = textDecoder.decode(resp.data).replace(/\0+$/, '')
      return this.banner
    } catch (err) {
      clearTimeout(timer)
      await this.close()
      throw err
    }
  }

  /** @internal */
  _sendPacket(command: number, arg0: number, arg1: number, data: Uint8Array): Promise<void> {
    if (this.closed) {
      return Promise.reject(new Error('ADB USB connection is closed'))
    }
    const hdr = encodeAdbHeader(command, arg0, arg1, data)
    const payload = data.byteLength > 0 ? new Uint8Array(data) : null

    const task = this.txChain.then(async () => {
      if (this.closed) throw new Error('ADB USB connection is closed')
      const hdrRes = await this.device.transferOut(this.epOut, hdr)
      if (hdrRes.status !== 'ok') {
        throw new Error(`USB OUT header transfer failed (${hdrRes.status})`)
      }
      if (payload && payload.byteLength > 0) {
        const dataRes = await this.device.transferOut(this.epOut, payload)
        if (dataRes.status !== 'ok') {
          throw new Error(`USB OUT payload transfer failed (${dataRes.status})`)
        }
        // Native ADB `zero_mask`: when a bulk OUT payload is an exact multiple of
        // wMaxPacketSize, send a Zero-Length Packet so Linux f_adb finishes the URB.
        if (payload.byteLength % this.epOutPacketSize === 0) {
          const zlpRes = await this.device.transferOut(this.epOut, new Uint8Array(0))
          if (zlpRes.status !== 'ok') {
            throw new Error(`USB OUT ZLP transfer failed (${zlpRes.status})`)
          }
        }
      }
    })
    // Keep txChain alive for future callers even if one packet fails.
    this.txChain = task.catch(() => undefined)
    return task
  }

  /** @internal */
  _sendOkay(localId: number, remoteId: number): Promise<void> {
    return this._sendPacket(A_OKAY, localId, remoteId, new Uint8Array(0))
  }

  /** @internal */
  _unregisterStream(localId: number): void {
    this.streams.delete(localId)
    this.pendingOpens.delete(localId)
  }

  private async usbReadRaw(requestLen: number): Promise<Uint8Array> {
    const res = await this.device.transferIn(this.epIn, requestLen)
    if (res.status !== 'ok') {
      throw new Error(`USB IN transfer failed (${res.status})`)
    }
    if (!res.data || res.data.byteLength === 0) {
      return new Uint8Array(0)
    }
    return new Uint8Array(
      res.data.buffer.slice(res.data.byteOffset, res.data.byteOffset + res.data.byteLength)
    )
  }

  private async readExactBytes(n: number): Promise<Uint8Array> {
    if (n === 0) return new Uint8Array(0)
    if (this.rxRemainder.byteLength >= n) {
      const out = this.rxRemainder.slice(0, n)
      this.rxRemainder = this.rxRemainder.subarray(n)
      return out
    }
    const out = new Uint8Array(n)
    let filled = 0
    if (this.rxRemainder.byteLength > 0) {
      out.set(this.rxRemainder, 0)
      filled = this.rxRemainder.byteLength
      this.rxRemainder = new Uint8Array(0)
    }
    const pkt = Math.max(64, this.epInPacketSize)
    while (filled < n) {
      const remaining = n - filled
      // Always request a multiple of wMaxPacketSize to prevent USB babble errors.
      const req = Math.min(16384, Math.ceil(remaining / pkt) * pkt)
      const chunk = await this.usbReadRaw(req)
      if (chunk.byteLength === 0) continue // skip ZLP
      if (chunk.byteLength <= remaining) {
        out.set(chunk, filled)
        filled += chunk.byteLength
      } else {
        out.set(chunk.subarray(0, remaining), filled)
        this.rxRemainder = chunk.subarray(remaining)
        filled = n
      }
    }
    return out
  }

  private async readPacket(): Promise<AdbPacket> {
    const hdr = await this.readExactBytes(24)
    const command = readU32LE(hdr, 0)
    const arg0 = readU32LE(hdr, 4)
    const arg1 = readU32LE(hdr, 8)
    const dataLen = readU32LE(hdr, 12)
    const dataCrc32 = readU32LE(hdr, 16)
    const magic = readU32LE(hdr, 20)

    if (magic !== ((command ^ 0xffffffff) >>> 0)) {
      throw new Error(
        `ADB packet magic mismatch (cmd=0x${command.toString(16)}, magic=0x${magic.toString(16)})`
      )
    }
    if (dataLen > 1024 * 1024) {
      throw new Error(`ADB packet length too large (${dataLen} bytes)`)
    }
    const data = dataLen > 0 ? await this.readExactBytes(dataLen) : new Uint8Array(0)
    if (
      this.remoteVersion === ADB_VERSION_V1 &&
      dataLen > 0 &&
      adbChecksum(data) !== dataCrc32
    ) {
      throw new Error(
        `ADB packet checksum mismatch (expected 0x${dataCrc32.toString(16)}, got 0x${adbChecksum(data).toString(16)})`
      )
    }
    return { command, arg0, arg1, dataCrc32, data }
  }

  private async rxLoop(): Promise<void> {
    try {
      while (!this.closed) {
        const pkt = await this.readPacket()
        this.dispatchPacket(pkt)
      }
    } catch (err) {
      this.rxRunning = false
      if (!this.closed) {
        const error = err instanceof Error ? err : new Error(String(err))
        this.failAllPending(error)
        this.closed = true
        this.disconnectCb?.(error)
      }
    }
  }

  private dispatchPacket(pkt: AdbPacket): void {
    switch (pkt.command) {
      case A_CNXN:
      case A_AUTH: {
        if (this.connectWaiter) {
          const w = this.connectWaiter
          this.connectWaiter = null
          w.resolve(pkt)
        }
        return
      }
      case A_OKAY: {
        const remoteId = pkt.arg0
        const localId = pkt.arg1
        const pending = this.pendingOpens.get(localId)
        if (pending) {
          this.pendingOpens.delete(localId)
          pending.stream.remoteId = remoteId
          this.streams.set(localId, pending.stream)
          pending.deferred.resolve(pending.stream)
          return
        }
        const stream = this.streams.get(localId)
        if (stream) {
          stream._onOkayFromDevice()
        }
        return
      }
      case A_WRTE: {
        const localId = pkt.arg1
        const stream = this.streams.get(localId)
        if (stream) {
          stream._onWriteFromDevice(pkt.data)
        } else if (pkt.arg0 !== 0) {
          // Ignore stale writes from an earlier session by closing remote stream.
          void this._sendPacket(A_CLSE, localId, pkt.arg0, new Uint8Array(0)).catch(() => undefined)
        }
        return
      }
      case A_CLSE: {
        const remoteId = pkt.arg0
        const localId = pkt.arg1
        const pending = this.pendingOpens.get(localId)
        if (pending) {
          this.pendingOpens.delete(localId)
          pending.deferred.reject(new Error('Device refused ADB stream open (CLSE)'))
          return
        }
        const stream = this.streams.get(localId)
        if (stream) {
          this.streams.delete(localId)
          stream._onCloseFromDevice()
          if (remoteId !== 0) {
            void this._sendPacket(A_CLSE, localId, remoteId, new Uint8Array(0)).catch(
              () => undefined
            )
          }
        }
        return
      }
      default:
        // Ignore A_SYNC or unknown advisory packets.
        return
    }
  }

  private failAllPending(err: Error): void {
    if (this.connectWaiter) {
      const w = this.connectWaiter
      this.connectWaiter = null
      w.reject(err)
    }
    for (const pending of this.pendingOpens.values()) {
      pending.deferred.reject(err)
    }
    this.pendingOpens.clear()
    for (const stream of this.streams.values()) {
      stream._onCloseFromDevice(err)
    }
    this.streams.clear()
  }

  async openStream(destination: string): Promise<AdbStream> {
    if (this.closed) throw new Error('ADB USB connection is closed')
    const localId = this.nextLocalId++
    const stream = new AdbStream(this, localId)
    const deferred = createDeferred<AdbStream>()
    this.pendingOpens.set(localId, { stream, deferred })

    const destBytes = textEncoder.encode(`${destination}\0`)
    try {
      await this._sendPacket(A_OPEN, localId, 0, destBytes)
    } catch (err) {
      this.pendingOpens.delete(localId)
      throw err
    }
    return deferred.promise
  }

  /**
   * Run a command over Android 5.0 legacy `shell:` and parse its exit code via
   * an embedded sentinel line (since Android 5.0 adbd lacks shell,v2/exec).
   */
  async shell(command: string): Promise<ShellResult> {
    const token = `__MUSICOS_RC_${this.nextLocalId}_${Math.floor(Math.random() * 1e6)}__`
    const wrapped = `(${command}); __rc=$?; echo ""; echo "${token}:$__rc"`
    const stream = await this.openStream(`shell:${wrapped}`)
    const parts: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const chunk = await stream.read()
        if (!chunk) break
        parts.push(chunk)
        total += chunk.byteLength
      }
    } finally {
      await stream.close()
    }

    const joined = new Uint8Array(total)
    let pos = 0
    for (const p of parts) {
      joined.set(p, pos)
      pos += p.byteLength
    }
    const rawText = textDecoder.decode(joined).replace(/\r\n/g, '\n').replace(/\r/g, '')
    const marker = `${token}:`
    const idx = rawText.lastIndexOf(marker)
    if (idx === -1) {
      return { stdout: rawText, exitCode: 0 }
    }
    const rcStr = rawText.slice(idx + marker.length).trim().split(/\s+/)[0]
    const exitCode = Number.isFinite(Number(rcStr)) ? Number(rcStr) : 1
    let stdout = rawText.slice(0, idx)
    if (stdout.endsWith('\n')) stdout = stdout.slice(0, -1)
    return { stdout, exitCode }
  }

  /**
   * Pull a remote file or block device via ADB Sync v1 (`RECV`), streaming
   * chunks directly to `onChunk` so multi-hundred-MiB partitions use O(1) RAM.
   */
  async syncPull(
    remotePath: string,
    onChunk: (chunk: Uint8Array) => Promise<void> | void,
    onProgress?: (p: SyncProgress) => void,
    expectedBytes?: number,
    signal?: AbortSignal
  ): Promise<number> {
    const stream = await this.openStream('sync:')
    const reader = new StreamByteReader(stream)
    try {
      const pathBytes = textEncoder.encode(remotePath)
      const req = new Uint8Array(8 + pathBytes.byteLength)
      req.set(encodeAscii4('RECV', pathBytes.byteLength), 0)
      req.set(pathBytes, 8)
      await stream.write(req)

      let transferred = 0
      while (true) {
        if (signal?.aborted) {
          throw new Error('Transfer aborted by user')
        }
        const hdr = await reader.readExact(8)
        const id = ascii4(hdr, 0)
        const len = readU32LE(hdr, 4)

        if (id === 'DATA') {
          if (len > 0) {
            await reader.pipeExact(len, async (chunk) => {
              await onChunk(chunk)
              transferred += chunk.byteLength
              onProgress?.({ transferredBytes: transferred, totalBytes: expectedBytes })
            })
          }
        } else if (id === 'DONE') {
          break
        } else if (id === 'FAIL') {
          const msgBytes = await reader.readExact(len)
          const msg = textDecoder.decode(msgBytes)
          throw new Error(`ADB sync RECV(${remotePath}) failed: ${msg}`)
        } else {
          throw new Error(`Unexpected ADB sync RECV response "${id}"`)
        }
      }
      return transferred
    } finally {
      await stream.close()
    }
  }

  async syncPullToBuffer(
    remotePath: string,
    onProgress?: (p: SyncProgress) => void,
    expectedBytes?: number,
    signal?: AbortSignal
  ): Promise<Uint8Array> {
    const chunks: Uint8Array[] = []
    let total = 0
    await this.syncPull(
      remotePath,
      (c) => {
        chunks.push(c.slice())
        total += c.byteLength
      },
      onProgress,
      expectedBytes,
      signal
    )
    const out = new Uint8Array(total)
    let pos = 0
    for (const c of chunks) {
      out.set(c, pos)
      pos += c.byteLength
    }
    return out
  }

  /**
   * Push bytes to a remote path via ADB Sync v1 (`SEND`).
   */
  async syncPush(
    remotePath: string,
    data: Uint8Array,
    options?: {
      mode?: number
      mtimeSec?: number
      onProgress?: (p: SyncProgress) => void
      signal?: AbortSignal
    }
  ): Promise<void> {
    const mode = options?.mode ?? 0o100644
    const mtimeSec = options?.mtimeSec ?? Math.floor(Date.now() / 1000)
    const stream = await this.openStream('sync:')
    const reader = new StreamByteReader(stream)
    try {
      const specBytes = textEncoder.encode(`${remotePath},${mode}`)
      const sendReq = new Uint8Array(8 + specBytes.byteLength)
      sendReq.set(encodeAscii4('SEND', specBytes.byteLength), 0)
      sendReq.set(specBytes, 8)
      await stream.write(sendReq)

      let sent = 0
      const total = data.byteLength
      const frame = new Uint8Array(8 + SYNC_MAX_DATA)
      frame[0] = 'D'.charCodeAt(0)
      frame[1] = 'A'.charCodeAt(0)
      frame[2] = 'T'.charCodeAt(0)
      frame[3] = 'A'.charCodeAt(0)

      for (let off = 0; off < total; off += SYNC_MAX_DATA) {
        if (options?.signal?.aborted) {
          throw new Error('Transfer aborted by user')
        }
        const chunkLen = Math.min(SYNC_MAX_DATA, total - off)
        writeU32LE(frame, 4, chunkLen)
        frame.set(data.subarray(off, off + chunkLen), 8)
        await stream.write(frame.subarray(0, 8 + chunkLen))
        sent += chunkLen
        options?.onProgress?.({ transferredBytes: sent, totalBytes: total })
      }

      await stream.write(encodeAscii4('DONE', mtimeSec))

      const resp = await reader.readExact(8)
      const id = ascii4(resp, 0)
      const len = readU32LE(resp, 4)
      if (id === 'OKAY') return
      if (id === 'FAIL') {
        const msg = textDecoder.decode(await reader.readExact(len))
        throw new Error(`ADB sync SEND(${remotePath}) failed: ${msg}`)
      }
      throw new Error(`Unexpected ADB sync SEND response "${id}"`)
    } finally {
      await stream.close()
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.rxRunning = false
    this.failAllPending(new Error('ADB USB connection closed'))
    if (this.interfaceNumber >= 0) {
      try {
        await this.device.releaseInterface(this.interfaceNumber)
      } catch {
        // ignore if already unplugged
      }
      this.interfaceNumber = -1
    }
    try {
      if (this.device.opened) {
        await this.device.close()
      }
    } catch {
      // ignore if already closed/unplugged
    }
  }
}
