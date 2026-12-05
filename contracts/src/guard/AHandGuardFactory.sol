// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {AHandCore} from "../AHandCore.sol";
import {IAHandGuardFactory, IHandNameReader} from "./IAHandGuard.sol";
import {
    AHandGuard,
    FLOOR_BPS as FLOOR_BPS_,
    MIN_GAS_K as MIN_GAS_K_,
    MIN_REWARD as MIN_REWARD_,
    MIN_AWARD_WINDOW as MIN_AWARD_WINDOW_
} from "./AHandGuard.sol";

/// @title  AHandGuardFactory
/// @notice Deploys the guard implementation over one Core, one USDC and the chain's Hand name reader, if it has
///         one, then clones it once per owner at `guardOf(owner)`: CREATE2 with the owner's address as the salt.
///         No owner.
contract AHandGuardFactory is IAHandGuardFactory {
    address public immutable IMPL;
    AHandCore public immutable CORE;
    address public immutable USDC;
    /// @notice The reader every guard of this factory asks at award; the zero address if this chain has none.
    IHandNameReader public immutable NAMES;

    uint16 public constant FLOOR_BPS = FLOOR_BPS_;
    uint16 public constant MIN_GAS_K = MIN_GAS_K_;
    uint256 public constant MIN_REWARD = MIN_REWARD_;
    uint32 public constant MIN_AWARD_WINDOW = MIN_AWARD_WINDOW_;

    mapping(address guard => bool) public isGuard;

    /// @dev A zero `names` is a chain with no Hand names: no name is checked at award there, and the
    ///      mod's signature, the deadline and the terms decide alone. Fixed for good, as Core and USDC are.
    constructor(AHandCore core, address usdc, IHandNameReader names) {
        CORE = core;
        USDC = usdc;
        NAMES = names;
        IMPL = address(new AHandGuard(core, usdc, names));
    }

    function guardOf(address owner) public view returns (address) {
        return Clones.predictDeterministicAddress(IMPL, _salt(owner));
    }

    function create(address owner) external returns (address guard) {
        if (owner == address(0)) revert ZeroOwner();
        guard = guardOf(owner);
        if (isGuard[guard]) return guard;

        Clones.cloneDeterministic(IMPL, _salt(owner));
        AHandGuard(guard).initialize(owner);
        isGuard[guard] = true;
        emit GuardCreated(owner, guard);
    }

    function _salt(address owner) private pure returns (bytes32) {
        return bytes32(uint256(uint160(owner)));
    }
}
