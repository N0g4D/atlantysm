/*
 * A simulated EIP-1193 wallet backed by an anvil node, for the app's end-to-end test (scripts/e2e.ts). It is injected
 * into the page before any of the page's scripts run, prefixed with
 *     window.__mockWalletConfig = { rpcUrl, account, chainId: "0x7a69", preAuthorized };
 * and installs `window.ethereum`. The test drives it through `window.__mockWallet`:
 *     setAccount(address)  emits accountsChanged, as a wallet whose user picks another account;
 *     setChain(chainId)    emits chainChanged (the node stays anvil: requests still go to it);
 *     lock()               emits accountsChanged([]), which wagmi takes as a disconnect;
 *     rejectNext(method)   makes the next request of that method fail as the user refusing it (4001);
 *     log                  every request, with its params, whether it succeeded, and the gas the wallet filled in.
 *
 * Every request that is not about accounts, permissions or the chain goes to the node, so anvil signs
 * `eth_sendTransaction` and `eth_signTypedData_v4` for its unlocked test accounts: no key lives here.
 *
 * Like a real wallet, it estimates the gas of a transaction that comes without a limit, which the app never sets
 * (SEASON0.md §4), and adds 30%. Anvil 1.7.1's own fill for a gasless `eth_sendTransaction` came out 4 gas short of
 * what `forge` used about half the time on the cleartext stack, whose gas depends on the values it stores.
 *
 * A classic script on purpose, with no import or export, so that the same text runs injected.
 */
(function () {
  function createMockWallet(config) {
    var state = {
      rpcUrl: config.rpcUrl,
      account: config.account,
      chainId: (config.chainId || "0x7a69").toLowerCase(),
      // A wallet hands out accounts only after the page asked for them, as MetaMask does.
      authorized: Boolean(config.preAuthorized),
      rejectNext: {},
      gasBuffer: config.gasBuffer || 1.3,
    };
    var listeners = {};
    var log = [];
    var nextId = 1;

    function emit(event, payload) {
      (listeners[event] || []).slice().forEach(function (fn) {
        try {
          fn(payload);
        } catch (e) {
          console.error("[mock-wallet] listener for", event, "threw", e);
        }
      });
    }

    function rpcError(code, message, data) {
      var error = new Error(message);
      error.code = code;
      if (data !== undefined) error.data = data;
      return error;
    }

    async function forward(method, params) {
      var response = await fetch(state.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: method, params: params || [] }),
      });
      var json = await response.json();
      if (json.error) throw rpcError(json.error.code, json.error.message, json.error.data);
      return json.result;
    }

    function accounts() {
      return state.authorized && state.account ? [state.account] : [];
    }

    function sameAddress(a, b) {
      return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
    }

    async function handle(method, params, entry) {
      if (state.rejectNext[method]) {
        delete state.rejectNext[method];
        throw rpcError(4001, "User rejected the request.");
      }
      switch (method) {
        case "eth_requestAccounts":
          state.authorized = true;
          return accounts();
        case "eth_accounts":
          return accounts();
        case "eth_chainId":
          return state.chainId;
        case "net_version":
          return String(parseInt(state.chainId, 16));
        case "wallet_requestPermissions":
          state.authorized = true;
          return [
            {
              parentCapability: "eth_accounts",
              caveats: [{ type: "restrictReturnedAccounts", value: accounts() }],
            },
          ];
        case "wallet_getPermissions":
          return state.authorized
            ? [{ parentCapability: "eth_accounts", caveats: [{ type: "restrictReturnedAccounts", value: accounts() }] }]
            : [];
        case "wallet_revokePermissions":
          state.authorized = false;
          return null;
        case "wallet_switchEthereumChain": {
          var wanted = String(params && params[0] && params[0].chainId).toLowerCase();
          if (wanted !== "0x7a69") throw rpcError(4902, "Unrecognized chain ID " + wanted + ".");
          if (state.chainId !== wanted) {
            state.chainId = wanted;
            emit("chainChanged", wanted);
          }
          return null;
        }
        case "wallet_addEthereumChain":
          return null;
        case "eth_sendTransaction":
        case "wallet_sendTransaction": {
          var tx = params && params[0];
          if (!state.authorized) throw rpcError(4100, "Unauthorized: call eth_requestAccounts first.");
          if (!tx || !sameAddress(tx.from, state.account)) throw rpcError(4100, "from is not the selected account.");
          if (state.chainId !== "0x7a69") throw rpcError(-32000, "The wallet is on another chain than the node.");
          // The page must send no gas limit (SEASON0.md §4): one that does fails here, whatever the test checks.
          if (tx.gas !== undefined && tx.gas !== null) {
            throw rpcError(-32602, "e2e: the page set a gas limit, which SEASON0.md §4 forbids.");
          }
          // The wallet estimates it and adds state.gasBuffer, as real wallets pad theirs (see the header).
          var estimate = BigInt(await forward("eth_estimateGas", [tx]));
          var padded = (estimate * BigInt(Math.round(state.gasBuffer * 100))) / 100n;
          tx = Object.assign({}, tx, { gas: "0x" + padded.toString(16) });
          entry.filledGas = { estimate: estimate.toString(), sent: padded.toString() };
          return forward("eth_sendTransaction", [tx]);
        }
        case "eth_signTypedData_v4":
        case "personal_sign":
        case "eth_sign": {
          if (!state.authorized) throw rpcError(4100, "Unauthorized: call eth_requestAccounts first.");
          var signer = method === "personal_sign" ? params[1] : params[0];
          if (!sameAddress(signer, state.account)) throw rpcError(4100, "The signer is not the selected account.");
          return forward(method, params);
        }
        default:
          return forward(method, params);
      }
    }

    var provider = {
      isMockWallet: true,
      request: async function (args) {
        var started = Date.now();
        var entry = { method: args.method, params: args.params };
        log.push(entry);
        try {
          var result = await handle(args.method, args.params, entry);
          entry.ok = true;
          return result;
        } catch (error) {
          entry.ok = false;
          entry.error = { code: error.code, message: error.message };
          throw error;
        } finally {
          entry.ms = Date.now() - started;
        }
      },
      on: function (event, fn) {
        (listeners[event] = listeners[event] || []).push(fn);
        return provider;
      },
      removeListener: function (event, fn) {
        listeners[event] = (listeners[event] || []).filter(function (other) {
          return other !== fn;
        });
        return provider;
      },
    };

    var control = {
      provider: provider,
      log: log,
      state: state,
      setAccount: function (address) {
        state.account = address;
        emit("accountsChanged", accounts());
      },
      setChain: function (chainId) {
        state.chainId = String(chainId).toLowerCase();
        emit("chainChanged", state.chainId);
      },
      lock: function () {
        state.authorized = false;
        emit("accountsChanged", []);
      },
      rejectNext: function (method) {
        state.rejectNext[method] = true;
      },
      methods: function () {
        return log.map(function (entry) {
          return entry.method;
        });
      },
    };
    provider.off = provider.removeListener;
    return control;
  }

  if (typeof window !== "undefined" && window.__mockWalletConfig) {
    var wallet = createMockWallet(window.__mockWalletConfig);
    window.__mockWallet = wallet;
    Object.defineProperty(window, "ethereum", { value: wallet.provider, configurable: true, writable: false });
    window.dispatchEvent(new Event("ethereum#initialized"));
  }
})();
