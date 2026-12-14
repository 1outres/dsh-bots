# To do

## Drop protobufjs from the Proton Mail row

`dsh plugin … add @loutres/dsh-bots` stops with `ERR_PNPM_IGNORED_BUILDS: protobufjs` unless the command has `'--allow-build=!protobufjs'` (README, "Install"). `protobufjs` comes from `@grpc/grpc-js` and `@grpc/proto-loader`, which the Proton Mail row uses to talk to Proton Mail Bridge (`packages/dsh-bots/src/connector-proton/host/bridge/grpc.ts`). Its install script only prints a warning.

Move the Proton Mail row to a gRPC client without install scripts (for example `@connectrpc/connect-node` with `@bufbuild/protobuf`), so a plain `dsh plugin … add` works. Check it against a real Proton Mail Bridge and against `dev/fake-proton-bridge`.
