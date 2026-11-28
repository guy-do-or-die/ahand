// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {AHandCore} from "../src/AHandCore.sol";
import {AHandSignals} from "../src/AHandSignals.sol";
import {AHandSignalsMeta} from "../src/AHandSignalsMeta.sol";

contract SignalsMetaTest is Test {
    AHandSignalsMeta meta;
    AHandSignals signals;

    function setUp() public {
        meta = new AHandSignalsMeta();
        signals = new AHandSignals(new AHandCore(), makeAddr("owner"), meta);
    }

    /// `whole` begins with `prefix`; returns what follows it.
    function _after(string memory whole, string memory prefix) internal pure returns (string memory rest) {
        bytes memory wholeBytes = bytes(whole);
        bytes memory prefixBytes = bytes(prefix);
        assertGe(wholeBytes.length, prefixBytes.length);
        for (uint256 position; position < prefixBytes.length; ++position) {
            assertEq(wholeBytes[position], prefixBytes[position]);
        }

        bytes memory restBytes = new bytes(wholeBytes.length - prefixBytes.length);
        for (uint256 position; position < restBytes.length; ++position) {
            restBytes[position] = wholeBytes[prefixBytes.length + position];
        }
        return string(restBytes);
    }

    /// The answer for a Signal is a JSON document carried in the address itself, with exactly a
    /// name, a description and a picture, and the picture is an SVG carried the same way: both
    /// begin with `data:` and their media type, or a wallet shows nothing. The picture is
    /// written out here letter for letter.
    function _assertSignal(uint256 id, string memory emoji, string memory title) internal view {
        string memory json = string(Base64.decode(_after(meta.uri(id), "data:application/json;base64,")));

        assertEq(vm.parseJsonKeys(json, "$").length, 3);
        assertEq(vm.parseJsonString(json, ".name"), string.concat(emoji, " ", title));
        assertEq(vm.parseJsonString(json, ".description"), "aHand soulbound signal");

        string memory svg =
            string(Base64.decode(_after(vm.parseJsonString(json, ".image"), "data:image/svg+xml;base64,")));
        assertEq(
            svg,
            string.concat(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 350 350" width="350" height="350">',
                '<rect width="100%" height="100%" fill="#101014"/>',
                '<text x="50%" y="54%" font-size="160" text-anchor="middle">',
                emoji,
                "</text>",
                '<text x="50%" y="88%" font-size="22" fill="#eeeeee" text-anchor="middle" ',
                'font-family="monospace">',
                title,
                "</text></svg>"
            )
        );
    }

    /// Each Signal has its hand and the word for what happened to that hand, as Core's events
    /// have it: a hand given, a hand thanked. The ids are the ones Signals mints.
    function test_uri_eachSignalHasItsHandAndWord() public view {
        _assertSignal(signals.SIGNAL_GIVE(), unicode"🙌", "Given");
        _assertSignal(signals.SIGNAL_THANK(), unicode"🙏", "Thanked");
    }

    /// For any other id the answer is empty: there is nothing to show.
    function testFuzz_uri_anyOtherIdIsEmpty(uint256 id) public view {
        vm.assume(id != signals.SIGNAL_GIVE() && id != signals.SIGNAL_THANK());

        assertEq(meta.uri(id), "");
    }

    /// All the Signals together are named.
    function test_name_namesTheCollection() public view {
        assertEq(meta.name(), "aHand Signals");
    }

    /// Asked through Signals, as a wallet asks, the answers are the same.
    function test_signals_passesTheAnswersOn() public view {
        assertEq(signals.uri(signals.SIGNAL_GIVE()), meta.uri(signals.SIGNAL_GIVE()));
        assertEq(signals.uri(signals.SIGNAL_THANK()), meta.uri(signals.SIGNAL_THANK()));
        assertEq(signals.uri(1), "");
        assertEq(signals.name(), "aHand Signals");
    }
}
