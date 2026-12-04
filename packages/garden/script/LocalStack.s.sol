// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {DeployLocalStack} from "@fhevm/host-contracts-cleartext/forge/script/DeployLocalStack.s.sol";
import {DEPLOYER_ADDRESS} from "@fhevm/host-contracts-cleartext/forge/src/_internal/LocalHostAddresses.sol";

/**
 * @title LocalStack
 * @notice Puts Zama's cleartext FHEVM stack on a local anvil, at the addresses `ZamaEthereumConfig` gives Garden on
 *         chain 31337, so that the scripted round can be played without Sepolia (`script/local.ts`).
 * @dev The stack that the test library deploys for the tests calls Forge's cheatcodes, which exist only inside a
 *      Forge test: on a node every encrypted operation would revert. Zama publishes the same stack without them,
 *      with the script that deploys it, in its `host-contracts-cleartext` package. That script signs as the stack's
 *      own deployer, a key its package derives from a published test mnemonic, because every address of the stack
 *      follows from that account's first transactions. All this one adds is the ETH the deployer needs.
 */
contract LocalStack is Script {
    function run() external {
        require(block.chainid == 31337, "LocalStack: for a local anvil only");
        // 100 ETH for the stack's deployer: on the node, which will execute the deployment, and here, where Forge
        // simulates it first. The node answers a bare `null`, which the `rpc` cheatcode cannot hand back as the bytes
        // its signature promises, so the call is made without decoding its answer.
        bytes memory fund = abi.encodeWithSignature(
            "rpc(string,string)",
            "anvil_setBalance",
            string.concat('["', vm.toString(DEPLOYER_ADDRESS), '","0x56bc75e2d63100000"]')
        );
        (bool taken,) = address(vm).call(fund);
        require(taken, "LocalStack: the node refused anvil_setBalance");
        vm.deal(DEPLOYER_ADDRESS, 100 ether);
        new DeployLocalStack().run();
    }
}
