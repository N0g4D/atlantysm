// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {externalEbool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {Garden} from "../../src/Garden.sol";
import {Deploy} from "../../script/Deploy.s.sol";

/// What the test asks of Zama's host contracts on Sepolia. Each answers only some of these.
interface IHost {
    function getVersion() external view returns (string memory);
    function getHCULimitAddress() external view returns (address);
    function getInputVerifierAddress() external view returns (address);
    function getGlobalHCUCapPerBlock() external view returns (uint48);
    function getMaxHCUPerTx() external view returns (uint48);
    function getMaxHCUDepthPerTx() external view returns (uint48);
    function getBlockMeter() external view returns (uint48 blockNumber, uint48 usedHCU);
    function isBlockHCUWhitelisted(address account) external view returns (bool);
    function paused() external view returns (bool);
}

/**
 * @dev SEASON0.md §6, what the other tests cannot show: they run on the test library's own host contracts, and Garden
 *      will run on Zama's. This one forks Sepolia and runs every call that changes Garden against the host contracts
 *      deployed there, as they are at the fork's block. Nothing is sent to the network.
 *
 *      It runs only when SEPOLIA_RPC_URL is set, and is skipped otherwise, so that the suite needs no network:
 *
 *          SEPOLIA_RPC_URL=<url> forge test --match-path "test/fork/*" -vv
 *
 *      SEPOLIA_FORK_BLOCK pins the block. Without it the fork is taken a few blocks behind the head.
 *
 *      - **Every call is its own transaction** (`isolate`, below), as on chain. A forge test is otherwise one
 *        transaction, and the host contracts would add up the HCU of the whole round and the depth of every handle in
 *        it.
 *      - **The HCU is the host's own count.** Sepolia's HCULimit meters each block for every application outside its
 *        whitelist. Each measured call is alone in its block here, so the meter reads what that call cost, and the
 *        test compares it with the row of SEASON0.md §2.6, measured on the test stack. It has no reading for the depth.
 *      - **Two answers are mocked**, the verifiers': no key here signs for Sepolia's coprocessors or for its KMS. The
 *        input verifier accepts the choice `attune` is given, and the KMS verifier accepts the outcome `publish` is
 *        given. The calls still reach both contracts as Garden makes them. The real proofs are for the round played on
 *        Sepolia itself (TASKS.md, T09).
 */
/// forge-config: default.isolate = true
contract SepoliaForkTest is Test {
    /// The caps SEASON0.md §2.3, rule 7, counts on.
    uint256 internal constant HCU_PER_TX_CAP = 20_000_000;
    uint256 internal constant HCU_DEPTH_CAP = 5_000_000;
    /// How far behind the head an unpinned fork is taken. A public endpoint spreads its calls over several nodes, and
    /// one that has not yet seen the newest block answers that it does not exist.
    uint256 internal constant BLOCKS_BEHIND = 8;

    uint64 internal constant STAKE = 40;

    Garden internal garden;
    IHost internal acl;
    IHost internal executor;
    IHost internal kmsVerifier;
    IHost internal inputVerifier;
    IHost internal hcuLimit;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal stranger = makeAddr("stranger");
    /// What Garden's address held before Garden was there. The fork deploys from forge's default sender, to an address
    /// that someone on Sepolia has sent ETH to: the case of SEASON0.md §2.1, ETH that arrives without a call, sits on
    /// top of the charges, and never moves.
    uint256 internal heldBefore;
    uint256 internal choices;

    function setUp() public {
        string memory url = vm.envOr("SEPOLIA_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 pinned = vm.envOr("SEPOLIA_FORK_BLOCK", uint256(0));
        if (pinned != 0) {
            vm.createSelectFork(url, pinned);
        } else {
            vm.createSelectFork(url);
            vm.rollFork(block.number - BLOCKS_BEHIND);
        }

        // The addresses Garden itself is configured with, never written out here (SEASON0.md §2).
        CoprocessorConfig memory config = ZamaConfig.getEthereumCoprocessorConfig();
        acl = IHost(config.ACLAddress);
        executor = IHost(config.CoprocessorAddress);
        kmsVerifier = IHost(config.KMSVerifierAddress);
        inputVerifier = IHost(executor.getInputVerifierAddress());
        hcuLimit = IHost(executor.getHCULimitAddress());

        // The deployment script itself, with the round's parameters: MANA comes fast enough to pay for a rise and a
        // stake within the test.
        _nextBlock(12);
        garden = new Deploy().round();
        assertEq(_metered(), 58_000, "deployment: the HCU in SEASON0.md 2.6");
        heldBefore = address(garden).balance;

        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);
    }

    /// SEASON0.md §6: the versions the host contracts report, the caps, and the whitelist.
    function testSepoliaEnforcesTheCapsTheDesignCountsOn() public {
        emit log_named_uint("block", block.number);
        emit log_named_string("ACL", acl.getVersion());
        emit log_named_string("FHEVMExecutor", executor.getVersion());
        emit log_named_string("KMSVerifier", kmsVerifier.getVersion());
        emit log_named_string("InputVerifier", inputVerifier.getVersion());
        emit log_named_string("HCULimit", hcuLimit.getVersion());
        emit log_named_uint("HCU cap per transaction", hcuLimit.getMaxHCUPerTx());
        emit log_named_uint("HCU depth cap per transaction", hcuLimit.getMaxHCUDepthPerTx());
        emit log_named_uint("HCU cap per block", hcuLimit.getGlobalHCUCapPerBlock());

        // While the ACL is paused every call that computes on an encrypted value reverts (SEASON0.md §2).
        assertFalse(acl.paused(), "the ACL is paused");
        assertEq(hcuLimit.getMaxHCUPerTx(), HCU_PER_TX_CAP, "the cap per transaction of SEASON0.md 2.3, rule 7");
        assertEq(hcuLimit.getMaxHCUDepthPerTx(), HCU_DEPTH_CAP, "the depth cap of SEASON0.md 2.3, rule 7");
        // Garden is on no whitelist, so it shares the cap per block with every other application. At its ceiling the
        // cap refuses nothing. Below it, a join or a close could fail in a busy block: then look at what blocks use
        // (`getBlockMeter`) before deploying.
        assertFalse(hcuLimit.isBlockHCUWhitelisted(address(garden)), "Garden is whitelisted");
        assertEq(hcuLimit.getGlobalHCUCapPerBlock(), type(uint48).max, "the cap per block is below its ceiling");
    }

    /**
     * @dev Every row of SEASON0.md §2.6 but the approvals, which never reach a host contract: a season with three
     *      living winners, as in `Hcu.t.sol`, closed at the most a close can cost, with a cancelled lobby, a transfer
     *      and a shatter on the way.
     */
    function testEveryCallCostsOnSepoliaWhatTheTableSays() public {
        vm.mockCall(
            address(kmsVerifier),
            abi.encodeWithSignature("verifyDecryptionEIP712KMSSignatures(bytes32[],bytes,bytes)"),
            abi.encode(true)
        );

        // Read before any prank, which the next call takes, whatever it is.
        uint256 charge = garden.CHARGE();
        uint256 lobbyTimeout = garden.LOBBY_TIMEOUT();
        uint256[6] memory crystals;
        for (uint256 i; i < 6; i++) {
            _nextBlock(12);
            vm.prank(i % 2 == 0 ? alice : bob);
            crystals[i] = garden.forge{value: charge}();
            _assertMetered("forge", 664_096);
        }
        assertEq(address(garden).balance, heldBefore + 6 * charge, "the charges");

        // Long enough for every crystal to cover its stake and for a rise to be paid.
        _nextBlock(200);
        _attune(alice, crystals[0]);
        _assertMetered("attune", 1_420_064);

        _nextBlock(12);
        vm.prank(alice);
        uint256 cancelled = garden.openLobby(crystals[0], STAKE);
        _assertMetered("openLobby", 466_064);

        _nextBlock(lobbyTimeout);
        vm.prank(alice);
        garden.cancelLobby(cancelled);
        _assertMetered("cancelLobby", 350_064);

        // Three duels, each between one of Alice's crystals and one of Bob's, give the season three winners.
        for (uint256 i; i < 3; i++) {
            _nextBlock(12);
            vm.prank(alice);
            uint256 lobby = garden.openLobby(crystals[2 * i], STAKE);
            _assertMetered("openLobby", 466_064);

            _nextBlock(12);
            vm.prank(bob);
            uint256 duel = garden.joinLobby(lobby, crystals[2 * i + 1]);
            _assertMetered("joinLobby", 2_045_096);

            // The outcome is whatever the publisher says here, since the KMS verifier is mocked. Garden still asks
            // Sepolia's verifier about the handle it stored.
            _nextBlock(12);
            vm.expectCall(
                address(kmsVerifier),
                abi.encodeWithSignature("verifyDecryptionEIP712KMSSignatures(bytes32[],bytes,bytes)")
            );
            vm.prank(stranger);
            garden.publish(duel, true, hex"00");
            _assertMetered("publish", 0);
        }
        (uint256[3] memory top,,) = garden.rankingOf(1);
        assertEq(top[0], crystals[0], "first");
        assertEq(top[1], crystals[2], "second");
        assertEq(top[2], crystals[4], "third");

        // A transfer of a winner, which takes its share under its new owner.
        _nextBlock(12);
        vm.prank(alice);
        garden.transferFrom(alice, bob, crystals[4]);
        _assertMetered("transferFrom", 64_032);

        _nextBlock(12);
        vm.prank(bob);
        garden.shatter(crystals[1]);
        _assertMetered("shatter", 295_000);
        assertEq(address(garden).balance, heldBefore + 5 * charge, "the charges after a shatter");
        assertEq(bob.balance, 1 ether - 2 * charge, "the charge came back");

        vm.warp(garden.GENESIS() + garden.SEASON_LENGTH() + garden.SEASON_CLOSE_DELAY());
        vm.roll(block.number + 1);
        vm.prank(stranger);
        garden.closeSeason(1);
        _assertMetered("closeSeason", 4_773_000);
    }

    /// The owner attunes. The choice is a handle nobody encrypted: the input verifier is told to accept it, and every
    /// operation of `attune` then runs on Sepolia's executor as it would on a real choice.
    function _attune(address owner, uint256 tokenId) internal {
        // A handle as the protocol lays one out: 21 bytes of hash, the input's index, the chain, the type (0, a
        // boolean) and the version (0).
        bytes32 choice = bytes32(bytes21(keccak256(abi.encode("choice", ++choices)))) | bytes32(block.chainid << 16);
        vm.mockCall(
            address(inputVerifier),
            abi.encodeWithSignature("verifyInput((address,address),bytes32,bytes)"),
            abi.encode(choice)
        );
        vm.expectCall(address(inputVerifier), abi.encodeWithSignature("verifyInput((address,address),bytes32,bytes)"));
        vm.prank(owner);
        garden.attune(tokenId, externalEbool.wrap(choice), hex"00");
    }

    /// Moves to a new block, where the meter starts from nothing.
    function _nextBlock(uint256 secs) internal {
        vm.warp(block.timestamp + secs);
        vm.roll(block.number + 1);
    }

    /// The HCU that Sepolia's HCULimit has metered in this block: the cost of the one call made in it. The meter keeps
    /// the last block that used any, so an older block there means this one has used none.
    function _metered() internal view returns (uint256) {
        (uint48 blockNumber, uint48 used) = hcuLimit.getBlockMeter();
        return blockNumber == block.number ? used : 0;
    }

    /// Exactly the row of SEASON0.md §2.6, as `Hcu.t.sol` pins it on the test stack.
    function _assertMetered(string memory name, uint256 transaction) internal {
        uint256 metered = _metered();
        emit log_named_uint(string.concat(name, ": HCU per transaction on Sepolia"), metered);
        assertEq(metered, transaction, string.concat(name, ": the HCU per transaction in SEASON0.md 2.6"));
        assertLt(metered, HCU_PER_TX_CAP / 2, string.concat(name, ": half of the cap per transaction"));
    }
}
