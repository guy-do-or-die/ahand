// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {IAHandSignalsMeta} from "../../src/AHandSignals.sol";

/// A metadata contract for tests: it answers with strings that show which contract was asked
/// and with which id.
contract EchoMeta is IAHandSignalsMeta {
    string label;

    constructor(string memory label_) {
        label = label_;
    }

    function uri(uint256 id) external view returns (string memory) {
        return string.concat(label, " uri ", Strings.toString(id));
    }

    function name() external view returns (string memory) {
        return string.concat(label, " name");
    }
}
