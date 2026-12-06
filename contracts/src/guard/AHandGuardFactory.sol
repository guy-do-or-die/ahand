// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {AHandCore} from "../AHandCore.sol";
import {AHandGuard} from "./AHandGuard.sol";
import {IAHandGuardFactory} from "./IAHandGuard.sol";

/// @title  AHandGuardFactory
/// @notice Deploys the guard implementation over one Core and one measure, then clones it once per
///         owner at `guardOf(owner)`: CREATE2 with the owner's address as the salt. No owner.
contract AHandGuardFactory is IAHandGuardFactory {
    /// @inheritdoc IAHandGuardFactory
    address public immutable implementation;
    /// @inheritdoc IAHandGuardFactory
    AHandCore public immutable core;
    /// @inheritdoc IAHandGuardFactory
    IERC20 public immutable measure;

    /// @inheritdoc IAHandGuardFactory
    mapping(address guard => bool) public isGuard;

    /// @dev The guard's least reward is written in millionths of a whole token, so the measure
    ///      must have six decimals.
    constructor(AHandCore core_, IERC20 measure_) {
        if (IERC20Metadata(address(measure_)).decimals() != 6) revert MeasureNotSixDecimals();
        core = core_;
        measure = measure_;
        implementation = address(new AHandGuard(core_, measure_));
    }

    /// @inheritdoc IAHandGuardFactory
    function create(address owner) external returns (address guard) {
        if (owner == address(0)) revert ZeroOwner();
        guard = guardOf(owner);
        if (isGuard[guard]) return guard;

        guard = Clones.cloneDeterministic(implementation, _salt(owner));
        AHandGuard(guard).initialize(owner);
        isGuard[guard] = true;
        emit GuardCreated(owner, guard);
    }

    /// @inheritdoc IAHandGuardFactory
    function guardOf(address owner) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, _salt(owner));
    }

    /// @dev The owner's address as the CREATE2 salt of its guard.
    function _salt(address owner) private pure returns (bytes32) {
        return bytes32(uint256(uint160(owner)));
    }
}
