// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {Garden} from "../src/Garden.sol";
import {Deploy} from "../script/Deploy.s.sol";

/**
 * @dev The deployment script (SEASON0.md §6). Garden's parameters are fixed for good when it is deployed, so the
 *      values the script deploys are part of the game: each is checked here against `RULES.md`, written out again
 *      rather than read from the script. The script's run against Sepolia's own host contracts is in
 *      `fork/Sepolia.t.sol`, and its run on a node in `script/local.ts`.
 */
contract DeployTest is TestFhevm {
    Deploy internal script;

    function setUp() public override {
        super.setUp();
        script = new Deploy();
    }

    /// RULES.md §12, row by row.
    function testSeasonZeroIsDeployedWithTheParametersOfTheRules() public {
        Garden garden = script.run();

        assertEq(garden.CHARGE(), 0.01 ether, "charge: 0.01 ETH");
        assertEq(garden.MANA_PER_DAY(), 100, "MANA flow: 100 MANA per crystal per day");
        assertEq(garden.SECONDS_PER_MANA(), 864, "one MANA every 864 seconds");
        assertEq(garden.LEVEL_COST(), 50, "level cost: 50 x L squared");
        assertEq(garden.MAX_LEVEL(), 10, "maximum level: 10");
        assertEq(garden.MIN_STAKE(), 10, "stake: from 10 MANA");
        assertEq(garden.MAX_STAKE(), 100, "stake: to 100 MANA");
        assertEq(garden.LOBBY_TIMEOUT(), 24 hours, "lobby timeout: 24 hours");
        assertEq(garden.SEASON_LENGTH(), 3 days, "season length: 3 days in Season 0");
        assertEq(garden.SEASON_CLOSE_DELAY(), 1 hours, "season close delay: 1 hour");
        assertEq(garden.FIRST_SHARE(), 50, "prize split: 50%");
        assertEq(garden.SECOND_SHARE(), 30, "prize split: 30%");
        assertEq(garden.THIRD_SHARE(), 20, "prize split: 20%");

        // Season 1 starts at the deployment, with no crystal and no charge held.
        assertEq(garden.GENESIS(), block.timestamp, "genesis");
        assertEq(garden.currentSeason(), 1, "season 1");
        assertEq(garden.totalSupply(), 0, "no crystal yet");
        assertEq(address(garden).balance, 0, "no charge yet");
    }

    /// RULES.md §7: a stake is at least a tenth of a day's MANA, so that it is never symbolic, and at most a day's.
    /// Garden's constructor does not hold the bounds to the flow (T08), so the values deployed must.
    function testSeasonZeroKeepsTheStakeWithinADaysMana() public view {
        Garden.Params memory params = script.seasonZero();
        assertEq(uint256(params.minStake) * 10, params.manaPerDay, "the lowest stake is a tenth of a day's MANA");
        assertEq(params.maxStake, params.manaPerDay, "the highest stake is a day's MANA");
    }

    /// TASKS.md, T09: the round's Garden is Season 0 with time compressed. Nothing else about the game differs.
    function testTheRoundsGardenDiffersFromSeasonZeroOnlyInTime() public {
        Garden.Params memory season = script.seasonZero();
        Garden.Params memory round = script.shortSeason();
        assertEq(round.charge, season.charge, "charge");
        assertEq(round.levelCost, season.levelCost, "level cost");
        assertEq(round.maxLevel, season.maxLevel, "maximum level");
        assertEq(round.minStake, season.minStake, "lowest stake");
        assertEq(round.maxStake, season.maxStake, "highest stake");
        assertEq(abi.encode(round.prizeShares), abi.encode(season.prizeShares), "prize split");

        Garden garden = script.round();
        // What the round needs of time. MANA comes fast enough for a rise and two stakes, one in a lobby cancelled and
        // one in a lobby fought, to be paid for in a small part of a season.
        uint256 toAccrue = uint256(round.levelCost + 2 * round.minStake) * garden.SECONDS_PER_MANA();
        assertLe(toAccrue * 10, round.seasonLength, "a rise and two stakes accrue within a tenth of a season");
        assertLe(round.lobbyTimeout * 10, round.seasonLength, "a lobby can be cancelled within a tenth of a season");
        // A duel fought at the very end of the season still has the delay to be decrypted and published on Sepolia.
        assertGe(round.seasonCloseDelay, 10 minutes, "ten minutes to publish a season's last duel");
        assertLe(round.seasonLength + round.seasonCloseDelay, 1 hours, "the round fits in an hour");
        assertEq(garden.SEASON_LENGTH(), round.seasonLength, "the deployed season length");
        assertEq(garden.SEASON_CLOSE_DELAY(), round.seasonCloseDelay, "the deployed close delay");
        assertEq(garden.LOBBY_TIMEOUT(), round.lobbyTimeout, "the deployed lobby timeout");
    }

    /// RULES.md §11: Season 0 is a testnet season. The configuration Garden inherits also knows Ethereum mainnet,
    /// where the script must not deploy.
    function testTheScriptRefusesMainnet() public {
        vm.chainId(1);
        vm.expectRevert("Deploy: Season 0 runs on Sepolia");
        script.run();
        vm.expectRevert("Deploy: Season 0 runs on Sepolia");
        script.round();
    }
}
