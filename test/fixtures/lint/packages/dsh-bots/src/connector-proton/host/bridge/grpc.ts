import { ChannelCredentials } from "@grpc/grpc-js"
import { loadSync } from "@grpc/proto-loader"

export const parts = [ChannelCredentials, loadSync]
