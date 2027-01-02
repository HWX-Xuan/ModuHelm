#![cfg_attr(windows, windows_subsystem = "windows")]
mod access;
mod artifacts;
mod basalt;
mod bridge;
mod capabilities;
mod catalog;
mod cloud;
mod context;
mod conversations;
mod desktop;
mod engines;
mod events;
mod harness;
mod images;
mod live;
mod local;
mod managed;
mod models;
mod native;
mod package;
mod params;
mod pixels;
mod plugins;
mod publisher;
mod recovery;
mod remote;
mod rpc;
mod runtime;
mod scheduler;
mod search;
mod security;
mod settings;
mod slots;
mod statistics;
mod store;
mod updates;
mod voice;
mod workbench;
#[cfg(windows)]
mod wsandbox;
use anyhow::{bail, ensure, Context, Result};
use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, Method, StatusCode, Uri},
    response::{Html, IntoResponse, Response},
    Json, Router,
};
use engines::*;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    net::TcpListener,
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc, OnceLock},
    time::{Duration, Instant},
};
use store::*;

fn loopback_port_free(port: u64) -> bool {
    if port == 0 || port > u16::MAX as u64 {
        return false;
    }
    TcpListener::bind(("127.0.0.1", port as u16)).is_ok()
}
mod hardware;
use hardware::*;
mod context_engine;
mod folds;
mod platform;
mod routes;
mod service;
mod services;
mod templates;
mod viewer;
use routes::*;
use service::*;
use viewer::*;
fn main() {
    let root = std::env::var_os("MODUHELM_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_else(|| ".".into()))
                .join("ModuHelm")
        });
    if let Err(e) = start(root.clone()) {
        if security::check_home(&root).is_err() {
            eprintln!("{e:#}");
            std::process::exit(1);
        }
        let _ = fs::create_dir_all(&root);
        let _ = fs::write(root.join("startup.log"), format!("{e:#}"));
        eprintln!("{e:#}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod cp1;
