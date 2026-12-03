// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice A token of eighteen decimals for tests that put it in a Uniswap pool of their own.
///         Two knobs, both off by default: a call made once when a transfer reaches `hookOn`, as
///         code a token runs on the way can do; and a fee taken from what reaches `feeTo` only.
contract PoolToken is ERC20 {
    address public hookOn;
    address public hookTarget;
    bytes public hookData;
    bool public lastHookOk;
    bytes public lastHookReturn;
    uint256 public feeBps;
    address public feeTo;

    constructor() ERC20("Pool token", "POOL") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// @notice The next transfer that reaches `on` first calls `target` with `data`, once.
    function arm(address on, address target, bytes calldata data) external {
        hookOn = on;
        hookTarget = target;
        hookData = data;
    }

    function setFee(uint256 bps, address to) external {
        feeBps = bps;
        feeTo = to;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (hookOn != address(0) && to == hookOn) {
            hookOn = address(0);
            (lastHookOk, lastHookReturn) = hookTarget.call(hookData);
        }
        if (feeBps != 0 && from != address(0) && to == feeTo) {
            uint256 fee = value * feeBps / 10_000;
            super._update(from, address(0), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

/// @notice A donee that is a contract and can be made to send its USDC away, as a donee with an
///         open way out could be made to while a donation runs.
contract LeakyDonee {
    function leak(address token, address to, uint256 amount) external {
        ERC20(token).transfer(to, amount);
    }
}

/// @notice A Uniswap v4 hook that only looks: before each swap it keeps the bytes it was given.
///         The PoolManager reads a hook's abilities from the low bits of its address, so a test
///         puts this code at an address whose bits say "before swap" and nothing else.
contract RecordingHook {
    bytes public lastHookData;
    uint256 public swaps;

    struct PoolKey {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct SwapParams {
        bool zeroForOne;
        int256 amountSpecified;
        uint160 sqrtPriceLimitX96;
    }

    function beforeSwap(
        address,
        PoolKey calldata,
        SwapParams calldata,
        bytes calldata hookData
    ) external returns (bytes4, int256, uint24) {
        lastHookData = hookData;
        ++swaps;
        return (this.beforeSwap.selector, 0, 0);
    }
}
