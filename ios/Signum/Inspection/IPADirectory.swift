import Foundation
import ZIPFoundation

struct IPADirectory {
    private static let plistLimit = 2 * 1024 * 1024
    private static let directoryLimit = 16 * 1024 * 1024
    private static let entryLimit = 50_000
    private static let expandedLimit = 16 * 1024 * 1024 * 1024

    private struct Entry {
        let path: String
        let isDirectory: Bool
        let method: CompressionMethod
        let checksum: UInt32
        let size: Int
        let bytes: Range<Int>
        let record: Range<Int>
    }

    let appName: String
    private let files: [String: Entry]

    init(file: FileHandle, size: Int) throws {
        // Classic single-disk ZIP only. A ZIP iterator can silently stop at a corrupt entry.
        guard size >= 22 else { throw IPAInspectionError.invalidArchive }
        let start = max(0, size - 22 - Int(UInt16.max))
        let tail = try file.zipBytes(at: start, count: size - start)
        guard let end = tail.range(of: Data([0x50, 0x4b, 0x05, 0x06]), options: .backwards,
                                   in: 0..<(tail.count - 18))?.lowerBound,
              end + 22 + tail.zip16(end + 20) == tail.count, tail.zip32(end + 4) == 0,
              tail.zip16(end + 8) == tail.zip16(end + 10) else { throw IPAInspectionError.invalidArchive }
        let count = tail.zip16(end + 10)
        let length = tail.zip32(end + 12)
        let offset = tail.zip32(end + 16)
        guard count <= Self.entryLimit, length <= Self.directoryLimit else { throw IPAInspectionError.limitExceeded }
        guard count > 0, count * 46 <= length, offset + length == start + end else {
            throw IPAInspectionError.invalidArchive
        }
        let directory = try file.zipBytes(at: offset, count: length)
        var cursor = 0
        var expanded = 0
        var paths = [String: Bool]()
        var records = [Range<Int>]()
        var app: String?
        var rootFiles = [String: Entry]()
        for _ in 0..<count {
            try Task.checkCancellation()
            let entry = try autoreleasepool {
                try Self.readEntry(directory, cursor: &cursor, file: file, before: offset)
            }
            expanded += entry.size
            guard expanded <= Self.expandedLimit else { throw IPAInspectionError.limitExceeded }
            records.append(entry.record)
            let key = entry.path.folding(options: .caseInsensitive, locale: nil)
            guard paths.updateValue(entry.isDirectory, forKey: key) == nil else { throw IPAInspectionError.duplicatePath }
            let parts = entry.path.split(separator: "/", omittingEmptySubsequences: false)
            guard parts.count <= 32, parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." && $0.utf8.count <= 255 }) else {
                throw IPAInspectionError.unsafePath
            }
            guard parts.count >= 2, parts[0] == "Payload", parts[1].hasSuffix(".app") else { continue }
            let folder = String(parts[1])
            guard folder.count > 4, app == nil || app == folder, parts.count > 2 || entry.isDirectory else {
                throw IPAInspectionError.invalidApplication
            }
            app = folder
            if parts.count == 3, !entry.isDirectory { rootFiles[String(parts[2])] = entry }
        }
        guard cursor == length else { throw IPAInspectionError.invalidArchive }
        var previousEnd = 0
        for record in records.sorted(by: { $0.lowerBound < $1.lowerBound }) {
            guard record.lowerBound == previousEnd else { throw IPAInspectionError.invalidArchive }
            previousEnd = record.upperBound
        }
        guard previousEnd == offset else { throw IPAInspectionError.invalidArchive }
        for path in paths.keys {
            for index in path.indices where path[index] == "/" {
                if paths[String(path[..<index])] == false { throw IPAInspectionError.unsafePath }
            }
        }
        guard let app, rootFiles["Info.plist"] != nil else { throw IPAInspectionError.invalidApplication }
        appName = String(app.dropLast(4))
        files = rootFiles
    }

    func hasExecutable(_ name: String) -> Bool {
        guard (1...255).contains(name.utf8.count), name != "Info.plist", let entry = files[name] else { return false }
        return entry.size > 0 && !entry.bytes.isEmpty
    }

    func infoPlist(from file: FileHandle) throws -> Data {
        guard let entry = files["Info.plist"], entry.size > 0 else { throw IPAInspectionError.invalidPlist }
        guard entry.size <= Self.plistLimit, entry.bytes.count <= Self.plistLimit,
              entry.size <= entry.bytes.count * 200 else { throw IPAInspectionError.limitExceeded }
        let input = try file.zipBytes(at: entry.bytes.lowerBound, count: entry.bytes.count)
        if entry.method == .none {
            guard input.crc32(checksum: 0) == entry.checksum else { throw IPAInspectionError.invalidPlist }
            return input
        }
        var output = Data(capacity: entry.size)
        var calls = 0
        let checksum: UInt32
        do {
            checksum = try Data.decompress(size: Int64(input.count), bufferSize: 32 * 1024, skipCRC32: false,
                                           provider: { position, length in
                let start = Int(position)
                guard start >= 0, length >= 0, start + length <= input.count else { throw IPAInspectionError.invalidPlist }
                return input.subdata(in: start..<(start + length))
            }, consumer: { chunk in
                calls += 1
                guard calls <= 512, chunk.count <= entry.size - output.count else { throw IPAInspectionError.limitExceeded }
                output.append(chunk)
            })
        } catch let error as IPAInspectionError {
            throw error
        } catch {
            throw IPAInspectionError.invalidPlist
        }
        guard output.count == entry.size, checksum == entry.checksum else { throw IPAInspectionError.invalidPlist }
        return output
    }

    private static func readEntry(_ data: Data, cursor: inout Int, file: FileHandle, before limit: Int) throws -> Entry {
        let i = cursor
        guard i + 46 <= data.count, data.zip32(i) == 0x02014b50 else { throw IPAInspectionError.invalidArchive }
        let flags = data.zip16(i + 8)
        let nameLength = data.zip16(i + 28)
        cursor = i + 46 + nameLength + data.zip16(i + 30) + data.zip16(i + 32)
        guard cursor <= data.count, data.zip16(i + 34) == 0, flags & ~0x080e == 0,
              let method = CompressionMethod(rawValue: UInt16(data.zip16(i + 10))) else {
            throw IPAInspectionError.invalidArchive
        }
        let name = data[(i + 46)..<(i + 46 + nameLength)]
        guard (1...1024).contains(nameLength), !name.contains(0x5c), !name.contains(0x3a),
              let path = String(bytes: name, encoding: .utf8), path.rangeOfCharacter(from: .controlCharacters) == nil,
              path.filter({ $0 == "/" }).count == name.filter({ $0 == 0x2f }).count else {
            throw IPAInspectionError.unsafePath
        }
        let isDirectory = path.hasSuffix("/")
        let attributes = data.zip32(i + 38)
        let kind = (attributes >> 16) & 0xf000
        guard kind == 0 || kind == (isDirectory ? 0x4000 : 0x8000), isDirectory || attributes & 0x10 == 0 else {
            throw IPAInspectionError.unsafePath
        }
        let packed = data.zip32(i + 20)
        let size = data.zip32(i + 24)
        let offset = data.zip32(i + 42)
        guard size < UInt32.max, method != .none || packed == size, size == 0 || packed > 0,
              !isDirectory || size == 0, offset + 30 + nameLength <= limit else { throw IPAInspectionError.invalidArchive }
        let local = try file.zipBytes(at: offset, count: 30 + nameLength)
        guard local.zip32(0) == 0x04034b50, local.zip16(6) == flags, local.zip16(8) == Int(method.rawValue),
              local.zip16(26) == nameLength, local.dropFirst(30).elementsEqual(name) else {
            throw IPAInspectionError.invalidArchive
        }
        let start = offset + local.count + local.zip16(28)
        let end = start + packed
        guard end <= limit else { throw IPAInspectionError.invalidArchive }
        let expected = data[(i + 16)..<(i + 28)]
        var recordEnd = end
        if flags & 8 == 0 {
            guard local[14..<26].elementsEqual(expected) else { throw IPAInspectionError.invalidArchive }
        } else {
            guard end + 12 <= limit else { throw IPAInspectionError.invalidArchive }
            let descriptor = try file.zipBytes(at: end, count: min(16, limit - end))
            if descriptor.prefix(12).elementsEqual(expected) {
                recordEnd += 12
            } else {
                guard descriptor.zip32(0) == 0x08074b50, descriptor.dropFirst(4).elementsEqual(expected) else {
                    throw IPAInspectionError.invalidArchive
                }
                recordEnd += 16
            }
        }
        return Entry(path: isDirectory ? String(path.dropLast()) : path, isDirectory: isDirectory, method: method,
                     checksum: UInt32(data.zip32(i + 16)), size: size, bytes: start..<end, record: offset..<recordEnd)
    }
}

private extension FileHandle {
    func zipBytes(at offset: Int, count: Int) throws -> Data {
        try seek(toOffset: UInt64(offset))
        guard let bytes = try read(upToCount: count), bytes.count == count else { throw IPAInspectionError.invalidArchive }
        return bytes
    }
}

private extension Data {
    func zip16(_ offset: Int) -> Int {
        withUnsafeBytes { Int(UInt16(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: UInt16.self))) }
    }

    func zip32(_ offset: Int) -> Int {
        withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: UInt32.self))) }
    }
}
