import CryptoKit
import Foundation

struct IPAMetadata: Codable, Equatable, Sendable {
    let name: String
    let bundleID: String
    let version: String?
    let build: String?
    let minimumOS: String?
    let sha256: String
    let fileSize: Int64
}

enum IPAInspectionError: LocalizedError, Equatable {
    case unreadable, invalidArchive, limitExceeded, unsafePath, duplicatePath
    case invalidApplication, invalidPlist, invalidBundleID, invalidExecutable

    var errorDescription: String? {
        switch self {
        case .unreadable: return "Не удалось прочитать файл IPA."
        case .invalidArchive: return "ZIP-архив повреждён или имеет неподдерживаемый формат."
        case .limitExceeded: return "Размер файла или число записей превышает допустимый предел."
        case .unsafePath: return "В архиве обнаружен небезопасный путь или ссылка."
        case .duplicatePath: return "В архиве обнаружены совпадающие пути."
        case .invalidApplication: return "В Payload должно быть ровно одно основное приложение с Info.plist."
        case .invalidPlist: return "Не удалось прочитать Info.plist основного приложения."
        case .invalidBundleID: return "В Info.plist отсутствует или неверно указан идентификатор приложения."
        case .invalidExecutable: return "Не найден корректный исполняемый файл основного приложения."
        }
    }
}

enum IPAInspector {
    private struct Info: Decodable {
        let CFBundleDisplayName: String?
        let CFBundleName: String?
        let CFBundleIdentifier: String?
        let CFBundleExecutable: String?
        let CFBundlePackageType: String?
        let CFBundleShortVersionString: String?
        let CFBundleVersion: String?
        let MinimumOSVersion: String?
    }

    static func inspect(_ fileURL: URL) throws -> IPAMetadata {
        do {
            guard fileURL.isFileURL, try fileURL.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                throw IPAInspectionError.unreadable
            }
            let file = try FileHandle(forReadingFrom: fileURL)
            defer { try? file.close() }
            let size = try file.seekToEnd()
            guard size < UInt32.max else { throw IPAInspectionError.limitExceeded }
            let directory = try IPADirectory(file: file, size: Int(size))
            let data = try directory.infoPlist(from: file)
            var format = PropertyListSerialization.PropertyListFormat.binary
            guard let info = try? PropertyListDecoder().decode(Info.self, from: data, format: &format),
                  format == .binary || format == .xml,
                  info.CFBundlePackageType == nil || info.CFBundlePackageType == "APPL" else {
                throw IPAInspectionError.invalidPlist
            }
            guard let id = info.CFBundleIdentifier, (1...255).contains(id.utf8.count),
                  id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == ".") }),
                  !id.hasPrefix("."), !id.hasSuffix("."), !id.contains("..") else {
                throw IPAInspectionError.invalidBundleID
            }
            guard let executable = info.CFBundleExecutable, directory.hasExecutable(executable) else {
                throw IPAInspectionError.invalidExecutable
            }
            let name = try text(info.CFBundleDisplayName) ?? text(info.CFBundleName) ?? directory.appName
            return try IPAMetadata(name: name, bundleID: id, version: text(info.CFBundleShortVersionString),
                                   build: text(info.CFBundleVersion), minimumOS: text(info.MinimumOSVersion),
                                   sha256: digest(file, size: size), fileSize: Int64(size))
        } catch let error as IPAInspectionError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw IPAInspectionError.unreadable
        }
    }

    private static func text(_ value: String?) throws -> String? {
        guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
        guard value.utf8.count <= 512, value.rangeOfCharacter(from: .controlCharacters) == nil else {
            throw IPAInspectionError.invalidPlist
        }
        return value
    }

    private static func digest(_ file: FileHandle, size: UInt64) throws -> String {
        try file.seek(toOffset: 0)
        var hash = SHA256()
        var remaining = size
        while remaining > 0 {
            try Task.checkCancellation()
            try autoreleasepool {
                guard let chunk = try file.read(upToCount: min(Int(remaining), 1024 * 1024)), !chunk.isEmpty else {
                    throw IPAInspectionError.unreadable
                }
                hash.update(data: chunk)
                remaining -= UInt64(chunk.count)
            }
        }
        guard try file.seekToEnd() == size else { throw IPAInspectionError.unreadable }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
