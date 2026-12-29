import XCTest
@testable import ChargePilotAgent

final class CPUTickSnapshotTests: XCTestCase {
    func testMachIdleTicksAreReadFromThirdCounter() throws {
        let previous = try XCTUnwrap(CPUTickSnapshot.fromMachTicks([100, 100, 700, 100]))
        let current = try XCTUnwrap(CPUTickSnapshot.fromMachTicks([150, 130, 1_550, 170]))
        let usage = try XCTUnwrap(current.utilization(since: previous))

        XCTAssertEqual(usage, 15, accuracy: 0.001)
    }

    func testMachTickParserRejectsUnexpectedCounterCount() {
        XCTAssertNil(CPUTickSnapshot.fromMachTicks([1, 2, 3]))
    }

    func testOnlyFixedUnexpiredShutdownCommandsValidate() throws {
        let command = ShutdownCommand(
            id: UUID(uuidString: "30f111ca-99ed-472c-a815-93e6581c5f7c")!,
            operation: "shutdown",
            gracePeriodSeconds: 60,
            expiresAt: Date().addingTimeInterval(120)
        )

        XCTAssertNoThrow(try command.validate())
    }

    func testExpiredOrUnknownShutdownCommandIsRejected() throws {
        let command = ShutdownCommand(
            id: UUID(uuidString: "30f111ca-99ed-472c-a815-93e6581c5f7c")!,
            operation: "shell",
            gracePeriodSeconds: 60,
            expiresAt: Date(timeIntervalSince1970: 0)
        )

        XCTAssertThrowsError(try command.validate())
    }

    func testApprovedSensorsAreFixedAndTyped() throws {
        guard case let .string(version) = try ChargePilotAgent.readApprovedSensor("os_version") else {
            return XCTFail("The OS version sensor must return text.")
        }
        XCTAssertFalse(version.isEmpty)

        guard case let .integer(uptime) = try ChargePilotAgent.readApprovedSensor("uptime_seconds") else {
            return XCTFail("The uptime sensor must return an integer.")
        }
        XCTAssertGreaterThanOrEqual(uptime, 0)

        XCTAssertThrowsError(try ChargePilotAgent.readApprovedSensor("zsh"))
    }

    func testSensorValueEncodesAsScalarJSON() throws {
        let data = try JSONEncoder().encode(SensorValue.integer(123))
        XCTAssertEqual(String(decoding: data, as: UTF8.self), "123")
    }

    func testRemoteScriptClaimEnforcesLanguageAndResourceLimits() throws {
        let valid = ScriptRunClaim(
            id: UUID(),
            claimToken: String(repeating: "a", count: 48),
            language: "python",
            script: "print('ready')",
            timeoutSeconds: 30,
            maxOutputBytes: 256 * 1024
        )
        XCTAssertNoThrow(try valid.validate())

        let invalid = ScriptRunClaim(
            id: UUID(),
            claimToken: String(repeating: "a", count: 48),
            language: "shell",
            script: "echo ready",
            timeoutSeconds: 30,
            maxOutputBytes: 256 * 1024
        )
        XCTAssertThrowsError(try invalid.validate())
    }

    func testScriptOutputCaptureDrainsOrderedChunksWithinByteLimit() {
        let capture = ScriptOutputCapture(maximumBytes: 10)

        XCTAssertFalse(capture.append(Data("out".utf8), stream: "stdout"))
        XCTAssertTrue(capture.append(Data("12345678".utf8), stream: "stderr"))

        let chunks = capture.drain()
        XCTAssertEqual(chunks.map(\.stream), ["stdout", "stderr"])
        XCTAssertEqual(chunks.map(\.content), ["out", "1234567"])
        XCTAssertTrue(capture.reachedLimit())
        XCTAssertTrue(capture.drain().isEmpty)
    }
}
