// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {Garden} from "../src/Garden.sol";

/**
 * @title Deploy
 * @notice Deploys Garden (docs/SEASON0.md §6). `run()` deploys Season 0, with the parameters of RULES.md §12.
 *         `round()` deploys the Garden that the scripted round of T09 plays on: the same game with time compressed,
 *         so that a rise, a duel whose stakes move and a season's close fit in under an hour.
 * @dev The script holds no key. `forge script` signs with the account it is given (`--account`, a hardware wallet, or
 *      anvil's unlocked accounts), and without `--broadcast` it only simulates the deployment against the chain's
 *      state. Garden has no owner, so the deployer is granted nothing and keeps no role (SEASON0.md §2).
 *      On Sepolia it is sent with `--skip-simulation`, so that the gas comes from the node. Sepolia runs Glamsterdam,
 *      whose gas Forge 1.7.1 does not know: by its own simulation it gives the deployment 5.9 million gas of the 31.2
 *      million it takes there (SEASON0.md §6).
 *      And with `--force`, so that every artifact is built again. Forge 1.7.1's cache does not count the remappings,
 *      which solc writes into the metadata at the end of the bytecode: an artifact older than a change to
 *      remappings.txt carries other metadata than the Garden this script deploys, and `--verify` finds no match.
 */
contract Deploy is Script {
    uint256 internal constant SEPOLIA = 11155111;
    /// Anvil, with the cleartext FHEVM stack that `script/LocalStack.s.sol` puts on it.
    uint256 internal constant LOCAL = 31337;

    /// Season 0.
    function run() external returns (Garden) {
        return _deploy(seasonZero());
    }

    /// The Garden of the scripted round.
    function round() external returns (Garden) {
        return _deploy(shortSeason());
    }

    /// RULES.md §12. `test/Deploy.t.sol` pins every value to the rules.
    function seasonZero() public pure returns (Garden.Params memory) {
        return Garden.Params({
            charge: 0.01 ether,
            manaPerDay: 100,
            seasonLength: 3 days,
            levelCost: 50,
            maxLevel: 10,
            minStake: 10,
            maxStake: 100,
            lobbyTimeout: 24 hours,
            seasonCloseDelay: 1 hours,
            prizeShares: [50, 30, 20]
        });
    }

    /**
     * @notice Season 0 with time compressed, for the round (TASKS.md, T09). Only what is measured in time changes:
     *         - MANA flows at one a second, the fastest the constructor allows, instead of one every 864 seconds. At
     *           the Season 0 rate a crystal would need 12 hours to pay for its first rise and 2.4 hours for the lowest
     *           stake, so a short round would move no MANA at all: every balance, stake and prize it checked would
     *           be zero.
     *         - A season lasts 30 minutes, long enough to attune, fight and publish on Sepolia, where every result
     *           waits for the coprocessors and the relayer.
     *         - A result counts for 10 minutes after the season ends, and then the season can be closed. That covers
     *           decrypting and publishing a duel fought in the season's last minutes (SEASON0.md §2.4, T06).
     *         - A lobby can be cancelled after a minute, so the round can cancel one without waiting a day.
     */
    function shortSeason() public pure returns (Garden.Params memory params) {
        params = seasonZero();
        params.manaPerDay = 1 days;
        params.seasonLength = 30 minutes;
        params.seasonCloseDelay = 10 minutes;
        params.lobbyTimeout = 1 minutes;
    }

    function _deploy(Garden.Params memory params) internal returns (Garden garden) {
        // `ZamaEthereumConfig` also knows Ethereum mainnet, where the charges would be real ETH. Season 0 is a testnet
        // season (RULES.md §11), and nothing here is audited.
        require(block.chainid == SEPOLIA || block.chainid == LOCAL, "Deploy: Season 0 runs on Sepolia");

        vm.startBroadcast();
        garden = new Garden(params);
        vm.stopBroadcast();

        console.log("Garden:", address(garden));
        console.log("  chain id            ", block.chainid);
        console.log("  CHARGE (wei)        ", garden.CHARGE());
        console.log("  MANA_PER_DAY        ", garden.MANA_PER_DAY());
        console.log("  SECONDS_PER_MANA    ", garden.SECONDS_PER_MANA());
        console.log("  SEASON_LENGTH (s)   ", garden.SEASON_LENGTH());
        console.log("  SEASON_CLOSE_DELAY  ", garden.SEASON_CLOSE_DELAY());
        console.log("  LOBBY_TIMEOUT (s)   ", garden.LOBBY_TIMEOUT());
        console.log("  LEVEL_COST          ", garden.LEVEL_COST());
        console.log("  MAX_LEVEL           ", garden.MAX_LEVEL());
        console.log("  MIN_STAKE, MAX_STAKE", garden.MIN_STAKE(), garden.MAX_STAKE());
        console.log("  shares (%)          ", garden.FIRST_SHARE(), garden.SECOND_SHARE(), garden.THIRD_SHARE());
    }
}
