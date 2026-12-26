import CryptoKit
import Foundation
import XCTest
import ZIPFoundation
@testable import Signum

final class InspectionTests: XCTestCase {
    private let plistPath = "Payload/Demo.app/Info.plist"
    private let executablePath = "Payload/Demo.app/Demo"
    private let executable = Data([0xcf, 0xfa, 0xed, 0xfe])

    func testReadsOnlyMainBinaryPlistAndHashesEntireArchive() throws {
        let info = try plist(["CFBundleDisplayName": "Демо", "CFBundleName": "Fallback",
                              "CFBundleShortVersionString": "1.2", "CFBundleVersion": "37", "MinimumOSVersion": "17.0"])
        let url = try archive([("Payload/Demo.app/Watch/Child.app/Info.plist", Data([0])),
                               (executablePath, executable), (plistPath, info),
                               ("Payload/Demo.app/PlugIns/Widget.appex/Info.plist", Data([1]))], method: .deflate)
        let bytes = try Data(contentsOf: url)
        let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        let expected = IPAMetadata(name: "Демо", bundleID: "org.example.demo", version: "1.2", build: "37",
                                   minimumOS: "17.0", sha256: hash, fileSize: Int64(bytes.count))
        XCTAssertEqual(try IPAInspector.inspect(url), expected)
    }

    func testReadsStoredXMLAndFallsBackToBundleNameOrFolder() throws {
        let cases: [([String: String], String)] = [(["CFBundleDisplayName": "  ", "CFBundleName": "Product"], "Product"), ([:], "Demo")]
        for (fields, name) in cases {
            let url = try archive([(plistPath, try plist(fields, format: .xml)), (executablePath, executable)])
            let info = try IPAInspector.inspect(url)
            XCTAssertEqual(info.name, name)
            XCTAssertNil(info.minimumOS)
            XCTAssertNil(info.build)
            XCTAssertNil(info.version)
        }
    }

    func testRejectsMissingOrAmbiguousMainApp() throws {
        let info = try plist()
        try reject(archive([("Payload/Demo.app/Watch/Child.app/Info.plist", info)]), .invalidApplication)
        try reject(archive([(plistPath, info), ("Payload/Other.app/Info.plist", info)]), .invalidApplication)
    }

    func testRejectsDuplicateAndCaseCollidingPaths() throws {
        let info = try plist()
        for duplicate in [plistPath, "payload/demo.app/INFO.plist"] {
            try reject(archive([(plistPath, info), (duplicate, info)]), .duplicatePath)
        }
    }

    func testRejectsUnsafeEntriesOutsideMainBundle() throws {
        let good = [(plistPath, try plist()), (executablePath, executable)]
        for path in ["../escape", "/absolute", "dir/../x", "dir/./x", "dir//x", "dir\\x", "C:/x", "dir/\0x"] {
            try reject(archive(good + [(path, Data([1]))]), .unsafePath)
        }
        try reject(archive(good + [("Payload", Data([1]))]), .unsafePath)
        try reject(archive(good, addLink: true), .unsafePath)
    }

    func testRejectsMalformedPlistAndIdentifier() throws {
        let array = try PropertyListSerialization.data(fromPropertyList: ["not a dictionary"], format: .binary, options: 0)
        for data in [Data(), Data("bad".utf8), array] {
            try reject(archive([(plistPath, data)]), .invalidPlist)
        }
        for id in ["", "com..app", "com.example/other", "com.bad id"] {
            try reject(archive([(plistPath, try plist(["CFBundleIdentifier": id]))]), .invalidBundleID)
        }
    }

    func testExecutableMustBeNonemptyFileInAppRoot() throws {
        let info = try plist()
        try reject(archive([(plistPath, info)]), .invalidExecutable)
        try reject(archive([(plistPath, info), (executablePath, Data())]), .invalidExecutable)
        for name in ["../Demo", "Info.plist", "nested/Demo", ""] {
            let forged = try plist(["CFBundleExecutable": name])
            try reject(archive([(plistPath, forged), ("Payload/Demo.app/nested/Demo", executable)]), .invalidExecutable)
        }
    }

    func testRejectsTruncationAndCorruptTrailingDirectoryRecord() throws {
        let url = try archive([(plistPath, try plist()), (executablePath, executable), ("tail", Data([1]))])
        var data = try Data(contentsOf: url)
        try data.dropLast().write(to: url)
        try reject(url, .invalidArchive)
        let last = try XCTUnwrap(data.range(of: Data([0x50, 0x4b, 0x01, 0x02]), options: .backwards))
        data[last.lowerBound] = 0
        try data.write(to: url)
        try reject(url, .invalidArchive)
        try Data().write(to: url)
        try reject(url, .invalidArchive)
    }

    func testRejectsLocalPathMismatchAndBadCRC() throws {
        let info = try plist()
        let url = try archive([(plistPath, info), (executablePath, executable)])
        let original = try Data(contentsOf: url)
        var data = original
        data[30] ^= 1
        try data.write(to: url)
        try reject(url, .invalidArchive)
        data = original
        let payload = try XCTUnwrap(data.range(of: info))
        data[payload.lowerBound + 8] ^= 1
        try data.write(to: url)
        try reject(url, .invalidPlist)
    }

    func testRejectsEncryptionAndExcessiveDirectoryCount() throws {
        let url = try archive([(plistPath, try plist()), (executablePath, executable)])
        let original = try Data(contentsOf: url)
        var data = original
        let central = try XCTUnwrap(data.range(of: Data([0x50, 0x4b, 0x01, 0x02])))
        data[6] |= 1
        data[central.lowerBound + 8] |= 1
        try data.write(to: url)
        try reject(url, .invalidArchive)
        data = original
        let end = data.count - 22
        data.replaceSubrange((end + 8)..<(end + 12), with: Data(repeating: 0xff, count: 4))
        try data.write(to: url)
        try reject(url, .limitExceeded)
    }

    func testRejectsExcessiveDeclaredSizeAndActualInflationPastDeclaredSize() throws {
        let url = try archive([(plistPath, try plist()), (executablePath, executable)], method: .deflate)
        var data = try Data(contentsOf: url)
        let central = try XCTUnwrap(data.range(of: Data([0x50, 0x4b, 0x01, 0x02])))
        for size in [UInt32(2 * 1024 * 1024 + 1), 1] {
            let bytes = withUnsafeBytes(of: size.littleEndian) { Data($0) }
            for offset in [22, central.lowerBound + 24] {
                data.replaceSubrange(offset..<(offset + 4), with: bytes)
            }
            try data.write(to: url)
            try reject(url, .limitExceeded)
        }
    }

    private func plist(_ fields: [String: String] = [:], format: PropertyListSerialization.PropertyListFormat = .binary) throws -> Data {
        let defaults = ["CFBundleIdentifier": "org.example.demo", "CFBundleExecutable": "Demo"]
        let values = defaults.merging(fields) { _, value in value }
        return try PropertyListSerialization.data(fromPropertyList: values, format: format, options: 0)
    }

    private func archive(_ entries: [(String, Data)], method: CompressionMethod = .none, addLink: Bool = false) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".ipa")
        let archive = try Archive(url: url, accessMode: .create)
        addTeardownBlock { try FileManager.default.removeItem(at: url) }
        for (path, data) in entries {
            try archive.addEntry(with: path, type: .file, uncompressedSize: Int64(data.count), compressionMethod: method) { position, size in
                let start = Int(position)
                return data.subdata(in: start..<min(start + size, data.count))
            }
        }
        if addLink {
            let target = Data("Demo".utf8)
            try archive.addEntry(with: "link", type: .symlink, uncompressedSize: Int64(target.count)) { _, _ in target }
        }
        return url
    }

    private func reject(_ url: URL, _ error: IPAInspectionError, file: StaticString = #filePath, line: UInt = #line) throws {
        XCTAssertThrowsError(try IPAInspector.inspect(url), file: file, line: line) { actual in
            XCTAssertEqual(actual as? IPAInspectionError, error, file: file, line: line)
            XCTAssertEqual(actual.localizedDescription, error.errorDescription, file: file, line: line)
        }
    }
}
