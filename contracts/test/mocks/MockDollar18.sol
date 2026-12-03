// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {BasicToken} from "./BasicToken.sol";

/// @notice An eighteen-decimal dollar stand-in, as DAI and USDS count: one whole token is 1e18.
contract MockDollar18 is BasicToken {
    string public name = "Mock Dollar 18";
    string public symbol = "mD18";
    uint8 public constant decimals = 18;
}

/// @notice A token with no decimals: one unit is one whole token, so a large amount counts
///         millions of times over.
contract WholeUnitToken is BasicToken {
    string public name = "Whole unit";
    string public symbol = "WHOLE";
    uint8 public constant decimals = 0;
}
