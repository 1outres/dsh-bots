# shellcheck shell=bash

select_image() {
  if [[ $1 == exit ]]; then
    export KIND=exit WHAT="exit image" IMAGE_ALIAS=dsh-bot-exit TAG_PREFIX=exit-image- BUILD_SCRIPT=build-exit-image.sh OPTION=" --exit"
    export ENV_TAG=EXIT_IMAGE_TAG ENV_SHA=EXIT_IMAGE_MANIFEST_SHA256 TS_TAG=EXIT_IMAGE_TAG TS_SHA=EXIT_MANIFEST_SHA256
  else
    export KIND=base WHAT="base image" IMAGE_ALIAS=dsh-bot-base TAG_PREFIX=image- BUILD_SCRIPT=build-base-image.sh OPTION=""
    export ENV_TAG=IMAGE_TAG ENV_SHA=IMAGE_MANIFEST_SHA256 TS_TAG=IMAGE_TAG TS_SHA=MANIFEST_SHA256
  fi
  export RELEASED_TAG=${!ENV_TAG} RELEASED_SHA=${!ENV_SHA}
}
