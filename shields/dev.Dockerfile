# Development image for the Shields fork: upstream's build image plus patch tooling.
FROM helium-shields-builder:trixie
USER root
RUN apt-get -y install quilt ccache nodejs npm less procps
USER builder
