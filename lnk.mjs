// 千川 v2 · 桌面快捷方式（纯 Node 写 .lnk 字节，不依赖 PowerShell/COM）
//
// 为什么不用 WScript.Shell：在部分受限环境里 node 无法 spawn 子进程（EPERM），
// 而快捷方式是 P0 的验收项，所以这里直接按 MS-SHLLINK 规范写二进制。
// 结构：Header(76B) + LinkInfo(带 ANSI+Unicode 绝对路径) + StringData + 终止块。

import fs from 'node:fs'
import path from 'node:path'

const CLSID_SHELL_LINK = [
  0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
]

const FLAG_HAS_LINK_TARGET_ID_LIST = 0x01
const FLAG_HAS_LINK_INFO = 0x02
const FLAG_HAS_NAME = 0x04
const FLAG_HAS_WORK_DIR = 0x10
const FLAG_HAS_ARGUMENTS = 0x20
const FLAG_HAS_ICON = 0x40
const FLAG_IS_UNICODE = 0x80

const SW_SHOWMINNOACTIVE = 7

function u16(value) {
  const buf = Buffer.alloc(2)
  buf.writeUInt16LE(value >>> 0, 0)
  return buf
}

function u32(value) {
  const buf = Buffer.alloc(4)
  buf.writeUInt32LE(value >>> 0, 0)
  return buf
}

const EMPTY4 = Buffer.alloc(4)

function ansiZ(text) {
  return Buffer.concat([Buffer.from(String(text), 'latin1'), Buffer.from([0])])
}

function wideZ(text) {
  return Buffer.concat([Buffer.from(String(text), 'utf16le'), Buffer.from([0, 0])])
}

// C:\\Windows\\System32\\cmd.exe 的 IDList 模板（PowerShell 生成后固化）。
// 快捷方式统一以 cmd.exe 为目标：它的绝对路径在所有 Windows 机器上一致，
// 因此不需要按目标文件现场生成 IDList；具体启动参数走 StringData 的 Arguments。
// 第 2 个 item 是卷标项（"C:\\"），装系统在 D 盘时只改这里的盘符即可。
const CMD_CHAIN_IDLIST_HEX =
  '350114001f50e04fd020ea3a6910a2d808002b30309d19002f433a5c000000000000000000000000000000000000005600310000000000795d4669100057696e646f777300400009000400efbe874f7748845d01502e0000004c060000000001000000000000000000000000000000942c0b00570069006e0064006f0077007300000016005a00310000000000795d8508100053797374656d33320000420009000400efbe874f7748845d01502e000000320e0000000001000000000000000000000000000000ba4e9200530079007300740065006d00330032000000180056003200006c04008a538f632000636d642e65786500400009000400efbe8a538f63845dae552e000000b9b2000000000100000000008000000000000000000005868e0063006d0064002e00650078006500000016000000'

export function cmdShortcutIdList(runtime) {
  const buf = Buffer.from(CMD_CHAIN_IDLIST_HEX, 'hex')
  const drive = (runtime && runtime.drive) || process.env.SystemDrive || 'C:'
  const letter = String(drive).slice(0, 1).toUpperCase().charCodeAt(0)
  buf[25] = letter
  buf[26] = 0x3a
  return buf
}

function buildHeader(flags, show) {
  return Buffer.concat([
    u32(0x4c),
    Buffer.from(CLSID_SHELL_LINK),
    u32(flags),
    u32(0x20),
    Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8),
    u32(0),
    u32(0),
    u32(show),
    u16(0),
    u16(0),
    u32(0),
    u32(0),
  ])
}

function buildLinkInfo(target) {
  const HEADER = 0x24
  // VolumeID: size(4) + driveType(4) + serial(4) + labelOffset(4) + 空卷标(1) = 17
  const volume = Buffer.concat([u32(0x11), u32(3), u32(0), u32(0x10), Buffer.from([0])])
  const baseAnsi = ansiZ(target)
  const suffixAnsi = Buffer.from([0])
  const baseWide = wideZ(target)
  const suffixWide = wideZ(String())

  const volumeOffset = HEADER
  const baseOffset = volumeOffset + volume.length
  const suffixOffset = baseOffset + baseAnsi.length
  const baseWideOffset = suffixOffset + suffixAnsi.length
  const suffixWideOffset = baseWideOffset + baseWide.length
  const total = suffixWideOffset + suffixWide.length

  const head = Buffer.concat([
    u32(total),
    u32(HEADER),
    u32(0x01),
    u32(volumeOffset),
    u32(baseOffset),
    u32(0),
    u32(suffixOffset),
    u32(baseWideOffset),
    u32(suffixWideOffset),
  ])
  return Buffer.concat([head, volume, baseAnsi, suffixAnsi, baseWide, suffixWide])
}

function stringData(text) {
  const value = String(text)
  return Buffer.concat([u16(value.length), Buffer.from(value, 'utf16le')])
}

export function buildLnk(opts) {
  const target = String(opts.target || String())
  if (!target) throw new Error('缺少 target')
  let flags = FLAG_HAS_LINK_INFO | FLAG_IS_UNICODE
  if (opts.idList) flags |= FLAG_HAS_LINK_TARGET_ID_LIST
  if (opts.desc) flags |= FLAG_HAS_NAME
  if (opts.workDir) flags |= FLAG_HAS_WORK_DIR
  if (opts.args) flags |= FLAG_HAS_ARGUMENTS
  if (opts.icon) flags |= FLAG_HAS_ICON
  const show = typeof opts.show === 'number' ? opts.show : SW_SHOWMINNOACTIVE

  const parts = [buildHeader(flags, show)]
  if (opts.idList) parts.push(opts.idList)
  parts.push(buildLinkInfo(target))
  if (opts.desc) parts.push(stringData(opts.desc))
  if (opts.workDir) parts.push(stringData(opts.workDir))
  if (opts.args) parts.push(stringData(opts.args))
  if (opts.icon) parts.push(stringData(opts.icon))
  parts.push(EMPTY4)
  return Buffer.concat(parts)
}

export function writeLnk(file, opts) {
  const data = buildLnk(opts)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
  return data.length
}