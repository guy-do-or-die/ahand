// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {AHandCore} from "../src/AHandCore.sol";
import {AHandSignals, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {AHandSignalsMeta} from "../src/AHandSignalsMeta.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract SignalsMetaTest is Test {
    AHandSignalsMeta meta;
    AHandSignals signals;

    function setUp() public {
        meta = new AHandSignalsMeta();
        signals = new AHandSignals(
            new AHandCore(),
            makeAddr("owner"),
            IERC20(makeAddr("USDC")),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            meta
        );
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

    /// The answer for a Signal is a JSON document carried in the URI itself, with exactly a name,
    /// a description and a picture, and the picture is an SVG carried the same way: both begin
    /// with `data:` and their media type, or a wallet shows nothing. Each Base64 text is the
    /// padded one in the standard alphabet: encoded again, what was decoded gives the same
    /// letters. The JSON and the picture are written out here letter for letter.
    function _assertSignal(uint256 id, string memory emoji, string memory title) internal view {
        string memory whole = meta.uri(id);
        string memory json = string(Base64.decode(_after(whole, "data:application/json;base64,")));
        assertEq(whole, string.concat("data:application/json;base64,", Base64.encode(bytes(json))));

        assertEq(vm.parseJsonKeys(json, "$").length, 3);
        assertEq(vm.parseJsonString(json, ".name"), string.concat(emoji, " ", title));
        assertEq(vm.parseJsonString(json, ".description"), "aHand soulbound signal");

        string memory image = vm.parseJsonString(json, ".image");
        assertEq(
            json,
            string.concat(
                '{"name":"', emoji, " ", title, '","description":"aHand soulbound signal","image":"', image, '"}'
            )
        );
        string memory svg = string(Base64.decode(_after(image, "data:image/svg+xml;base64,")));
        assertEq(image, string.concat("data:image/svg+xml;base64,", Base64.encode(bytes(svg))));
        assertEq(
            svg,
            string.concat(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 350 350" width="350" height="350">',
                '<rect width="100%" height="100%" fill="#101014"/>',
                '<text x="50%" y="54%" font-size="160" fill="#eeeeee" text-anchor="middle">',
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
    /// have it: a hand raised, shaken, given, thanked, a thumb up, a thumb down. The ids are the ones
    /// Signals mints.
    function test_uri_eachSignalHasItsHandAndWord() public view {
        _assertSignal(signals.SIGNAL_RAISE(), unicode"✋", "Raised");
        _assertSignal(signals.SIGNAL_SHAKE(), unicode"🤝", "Shaken");
        _assertSignal(signals.SIGNAL_GIVE(), unicode"🙌", "Given");
        _assertSignal(signals.SIGNAL_THANK(), unicode"🙏", "Thanked");
        _assertSignal(signals.SIGNAL_UP(), unicode"👍", "Up");
        _assertSignal(signals.SIGNAL_DOWN(), unicode"👎", "Down");
    }

    /// For any other id the answer is empty: there is nothing to show.
    function testFuzz_uri_anyOtherIdIsEmpty(uint256 id) public view {
        vm.assume(id != signals.SIGNAL_GIVE() && id != signals.SIGNAL_THANK() && id != signals.SIGNAL_UP());
        vm.assume(id != signals.SIGNAL_DOWN() && id != signals.SIGNAL_SHAKE() && id != signals.SIGNAL_RAISE());

        assertEq(meta.uri(id), "");
    }

    /// The answers are the same whoever asks and at any time.
    function testFuzz_answers_sameWhoeverAsksAndWhenever(address caller, uint256 time) public {
        string memory give = meta.uri(3);
        string memory thank = meta.uri(4);
        string memory up = meta.uri(5);
        string memory down = meta.uri(6);

        vm.warp(time);
        vm.startPrank(caller);
        assertEq(meta.uri(3), give);
        assertEq(meta.uri(4), thank);
        assertEq(meta.uri(5), up);
        assertEq(meta.uri(6), down);
        assertEq(meta.name(), "aHand Signals");
        vm.stopPrank();
    }

    /// All the Signals together are named.
    function test_name_namesTheCollection() public view {
        assertEq(meta.name(), "aHand Signals");
    }

    /// Asked through Signals, as a wallet asks, the answers are the same.
    function test_signals_passesTheAnswersOn() public view {
        assertEq(signals.uri(signals.SIGNAL_GIVE()), meta.uri(signals.SIGNAL_GIVE()));
        assertEq(signals.uri(signals.SIGNAL_THANK()), meta.uri(signals.SIGNAL_THANK()));
        assertEq(signals.uri(signals.SIGNAL_UP()), meta.uri(signals.SIGNAL_UP()));
        assertEq(signals.uri(signals.SIGNAL_DOWN()), meta.uri(signals.SIGNAL_DOWN()));
        assertEq(signals.uri(7), "");
        assertEq(signals.name(), "aHand Signals");
    }
}
