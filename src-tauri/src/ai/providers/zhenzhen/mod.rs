use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::multipart::{Form, Part};
use reqwest::Client;
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::RwLock;
use tokio::time::{sleep, Duration};

use crate::ai::error::AIError;
use crate::ai::{
    AIProvider, GenerateRequest, ProviderTaskHandle, ProviderTaskPollResult, ProviderTaskSubmission,
};

const BASE_URL: &str = "https://ai.t8star.cn";
const GENERATIONS_PATH: &str = "/v1/images/generations";
const EDITS_PATH: &str = "/v1/images/edits";
const TASK_STATUS_PATH_PREFIX: &str = "/v1/images/tasks/";
const POLL_INTERVAL_MS: u64 = 2500;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ZhenzhenImagesModeStrategy {
    EditsWhenReferenceImages,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ZhenzhenImagesMode {
    Generations,
    Edits,
}

#[derive(Clone, Copy, Debug)]
struct ZhenzhenModelDescriptor {
    ui_model: &'static str,
    images_mode_strategy: ZhenzhenImagesModeStrategy,
    max_reference_images: usize,
    size_field_name: Option<&'static str>,
    supports_aspect_ratio: bool,
}

#[derive(Clone, Copy, Debug)]
struct ResolvedModelConfig {
    descriptor: &'static ZhenzhenModelDescriptor,
    api_model: &'static str,
    images_mode: Option<ZhenzhenImagesMode>,
}

const ZHENZHEN_MODELS: [ZhenzhenModelDescriptor; 3] = [
    ZhenzhenModelDescriptor {
        ui_model: "nano-banana-2",
        images_mode_strategy: ZhenzhenImagesModeStrategy::EditsWhenReferenceImages,
        max_reference_images: 14,
        size_field_name: Some("image_size"),
        supports_aspect_ratio: true,
    },
    ZhenzhenModelDescriptor {
        ui_model: "nano-banana-pro",
        images_mode_strategy: ZhenzhenImagesModeStrategy::EditsWhenReferenceImages,
        max_reference_images: 14,
        size_field_name: Some("image_size"),
        supports_aspect_ratio: true,
    },
    ZhenzhenModelDescriptor {
        ui_model: "gpt-image-2",
        images_mode_strategy: ZhenzhenImagesModeStrategy::EditsWhenReferenceImages,
        max_reference_images: 4,
        size_field_name: Some("size"),
        supports_aspect_ratio: false,
    },
];

pub struct ZhenzhenProvider {
    client: Client,
    api_key: Arc<RwLock<Option<String>>>,
}

impl ZhenzhenProvider {
    pub fn new() -> Self {
        Self {
            client: Client::new(),
            api_key: Arc::new(RwLock::new(None)),
        }
    }

    fn sanitize_model(model: &str) -> String {
        model
            .split_once('/')
            .map(|(_, bare)| bare.to_string())
            .unwrap_or_else(|| model.to_string())
    }

    fn find_model_descriptor(model: &str) -> Option<&'static ZhenzhenModelDescriptor> {
        let sanitized = Self::sanitize_model(model);
        ZHENZHEN_MODELS
            .iter()
            .find(|descriptor| descriptor.ui_model == sanitized)
    }

    fn resolve_model_config(request: &GenerateRequest) -> Result<ResolvedModelConfig, AIError> {
        let descriptor = Self::find_model_descriptor(&request.model)
            .ok_or_else(|| AIError::ModelNotSupported(request.model.clone()))?;

        let images_mode = match descriptor.images_mode_strategy {
            ZhenzhenImagesModeStrategy::EditsWhenReferenceImages => Some(
                if request
                    .reference_images
                    .as_ref()
                    .map(|images| !images.is_empty())
                    .unwrap_or(false)
                {
                    ZhenzhenImagesMode::Edits
                } else {
                    ZhenzhenImagesMode::Generations
                },
            ),
        };

        Ok(ResolvedModelConfig {
            descriptor,
            api_model: descriptor.ui_model,
            images_mode,
        })
    }

    fn decode_file_url_path(value: &str) -> String {
        let raw = value.trim_start_matches("file://");
        let decoded = urlencoding::decode(raw)
            .map(|result| result.into_owned())
            .unwrap_or_else(|_| raw.to_string());
        let normalized = if decoded.starts_with('/')
            && decoded.len() > 2
            && decoded.as_bytes().get(2) == Some(&b':')
        {
            &decoded[1..]
        } else {
            &decoded
        };
        normalized.to_string()
    }

    fn source_to_bytes(source: &str) -> Result<Vec<u8>, AIError> {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            return Err(AIError::InvalidRequest(
                "zhenzhen reference image source is empty".to_string(),
            ));
        }

        if let Some((meta, payload)) = trimmed.split_once(',') {
            if meta.starts_with("data:") && meta.ends_with(";base64") && !payload.is_empty() {
                return STANDARD.decode(payload).map_err(|error| {
                    AIError::InvalidRequest(format!(
                        "zhenzhen invalid data-url base64 payload: {}",
                        error
                    ))
                });
            }
        }

        let likely_base64 = trimmed.len() > 256
            && trimmed
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == '+' || ch == '/' || ch == '=');
        if likely_base64 {
            return STANDARD.decode(trimmed).map_err(|error| {
                AIError::InvalidRequest(format!(
                    "zhenzhen invalid base64 payload: {}",
                    error
                ))
            });
        }

        let path = if trimmed.starts_with("file://") {
            PathBuf::from(Self::decode_file_url_path(trimmed))
        } else {
            PathBuf::from(trimmed)
        };
        std::fs::read(&path).map_err(|error| {
            AIError::InvalidRequest(format!(
                "zhenzhen failed to read local image path \"{}\": {}",
                path.to_string_lossy(),
                error
            ))
        })
    }

    async fn source_to_upload_bytes(&self, source: &str) -> Result<Vec<u8>, AIError> {
        let trimmed = source.trim();
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            let response = self.client.get(trimmed).send().await?;
            if !response.status().is_success() {
                let status = response.status();
                let body = response.text().await.unwrap_or_default();
                return Err(AIError::Provider(format!(
                    "zhenzhen failed to download reference image {}: {} {}",
                    trimmed, status, body
                )));
            }
            return Ok(response.bytes().await?.to_vec());
        }

        Self::source_to_bytes(trimmed)
    }

    fn build_data_url(source: &str) -> Result<String, AIError> {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            return Err(AIError::InvalidRequest(
                "zhenzhen generation reference image source is empty".to_string(),
            ));
        }

        if trimmed.starts_with("http://") || trimmed.starts_with("https://") || trimmed.starts_with("data:") {
            return Ok(trimmed.to_string());
        }

        let bytes = Self::source_to_bytes(trimmed)?;
        Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
    }

    fn extract_seed(extra_params: &Option<std::collections::HashMap<String, Value>>) -> Option<i64> {
        extra_params
            .as_ref()
            .and_then(|params| params.get("seed"))
            .and_then(|raw| raw.as_i64())
            .filter(|seed| *seed > 0)
    }

    fn is_reserved_extra_param_key(key: &str) -> bool {
        matches!(key, "seed")
    }

    fn append_extra_params_to_json_body(
        extra_params: &Option<std::collections::HashMap<String, Value>>,
        body: &mut Map<String, Value>,
    ) {
        if let Some(params) = extra_params.as_ref() {
            for (key, value) in params {
                if Self::is_reserved_extra_param_key(key) {
                    continue;
                }
                body.insert(key.clone(), value.clone());
            }
        }
    }

    fn json_value_to_form_text(value: &Value) -> Option<String> {
        match value {
            Value::Null => None,
            Value::Bool(raw) => Some(raw.to_string()),
            Value::Number(raw) => Some(raw.to_string()),
            Value::String(raw) => Some(raw.clone()),
            Value::Array(_) | Value::Object(_) => serde_json::to_string(value).ok(),
        }
    }

    fn append_extra_params_to_form(
        form: Form,
        extra_params: &Option<std::collections::HashMap<String, Value>>,
    ) -> Form {
        let mut next_form = form;
        if let Some(params) = extra_params.as_ref() {
            for (key, value) in params {
                if Self::is_reserved_extra_param_key(key) {
                    continue;
                }
                if let Some(serialized) = Self::json_value_to_form_text(value) {
                    next_form = next_form.text(key.clone(), serialized);
                }
            }
        }
        next_form
    }

    fn append_common_image_api_fields(
        request: &GenerateRequest,
        descriptor: &ZhenzhenModelDescriptor,
        body: &mut Map<String, Value>,
        size_field_name: Option<&str>,
    ) {
        body.insert("prompt".to_string(), json!(request.prompt));
        body.insert("response_format".to_string(), json!("url"));

        if descriptor.supports_aspect_ratio {
            body.insert("aspect_ratio".to_string(), json!(request.aspect_ratio));
        }

        if let Some(field_name) = size_field_name {
            body.insert(field_name.to_string(), json!(request.size));
        }

        if let Some(seed) = Self::extract_seed(&request.extra_params) {
            body.insert("seed".to_string(), json!(seed));
        }
    }

    fn append_common_image_form_fields(
        request: &GenerateRequest,
        descriptor: &ZhenzhenModelDescriptor,
        form: Form,
        size_field_name: Option<&str>,
    ) -> Form {
        let mut next_form = form
            .text("prompt", request.prompt.clone())
            .text("response_format", "url");

        if descriptor.supports_aspect_ratio {
            next_form = next_form.text("aspect_ratio", request.aspect_ratio.clone());
        }

        if let Some(field_name) = size_field_name {
            next_form = next_form.text(field_name.to_string(), request.size.clone());
        }

        if let Some(seed) = Self::extract_seed(&request.extra_params) {
            next_form = next_form.text("seed", seed.to_string());
        }

        next_form
    }

    async fn submit_images_generations(
        &self,
        api_key: &str,
        request: &GenerateRequest,
        config: ResolvedModelConfig,
    ) -> Result<Value, AIError> {
        let endpoint = format!("{}{}", BASE_URL, GENERATIONS_PATH);
        let mut body = Map::new();
        body.insert("model".to_string(), json!(config.api_model));
        Self::append_common_image_api_fields(
            request,
            config.descriptor,
            &mut body,
            config.descriptor.size_field_name,
        );
        Self::append_extra_params_to_json_body(&request.extra_params, &mut body);

        if let Some(reference_images) = request.reference_images.as_ref().filter(|images| !images.is_empty()) {
            let encoded_images = reference_images
                .iter()
                .take(config.descriptor.max_reference_images)
                .map(|image| Self::build_data_url(image))
                .collect::<Result<Vec<_>, _>>()?;
            body.insert("image".to_string(), json!(encoded_images));
        }

        let response = self
            .client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&Value::Object(body))
            .send()
            .await?;

        let status = response.status();
        let raw_response = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(AIError::Provider(format!(
                "zhenzhen generations failed {}: {}",
                status, raw_response
            )));
        }

        serde_json::from_str::<Value>(&raw_response).map_err(|error| {
            AIError::Provider(format!(
                "zhenzhen generations invalid JSON response: {}; raw={}",
                error, raw_response
            ))
        })
    }

    async fn submit_images_edits(
        &self,
        api_key: &str,
        request: &GenerateRequest,
        config: ResolvedModelConfig,
    ) -> Result<Value, AIError> {
        let endpoint = format!("{}{}", BASE_URL, EDITS_PATH);
        let mut form = Form::new().text("model", config.api_model.to_string());
        form = Self::append_common_image_form_fields(
            request,
            config.descriptor,
            form,
            config.descriptor.size_field_name,
        );
        form = Self::append_extra_params_to_form(form, &request.extra_params);

        let reference_images = request
            .reference_images
            .as_ref()
            .filter(|images| !images.is_empty())
            .ok_or_else(|| {
                AIError::InvalidRequest(
                    "zhenzhen edits mode requires at least one reference image".to_string(),
                )
            })?;

        for (index, source) in reference_images
            .iter()
            .take(config.descriptor.max_reference_images)
            .enumerate()
        {
            let bytes = self.source_to_upload_bytes(source).await?;
            let part = Part::bytes(bytes)
                .file_name(format!("reference-{}.png", index + 1))
                .mime_str("image/png")
                .map_err(|error| {
                    AIError::Provider(format!("zhenzhen invalid image mime part: {}", error))
                })?;
            form = form.part("image", part);
        }

        let response = self
            .client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .multipart(form)
            .send()
            .await?;

        let status = response.status();
        let raw_response = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(AIError::Provider(format!(
                "zhenzhen edits failed {}: {}",
                status, raw_response
            )));
        }

        serde_json::from_str::<Value>(&raw_response).map_err(|error| {
            AIError::Provider(format!(
                "zhenzhen edits invalid JSON response: {}; raw={}",
                error, raw_response
            ))
        })
    }

    fn extract_task_id(value: &Value) -> Option<String> {
        value
            .pointer("/task_id")
            .and_then(|raw| raw.as_str())
            .map(|raw| raw.trim().to_string())
            .filter(|task_id| !task_id.is_empty())
            .or_else(|| {
                value
                    .pointer("/data/task_id")
                    .and_then(|raw| raw.as_str())
                    .map(|raw| raw.trim().to_string())
                    .filter(|task_id| !task_id.is_empty())
            })
            .or_else(|| {
                value
                    .pointer("/data/data/task_id")
                    .and_then(|raw| raw.as_str())
                    .map(|raw| raw.trim().to_string())
                    .filter(|task_id| !task_id.is_empty())
            })
    }

    fn extract_image_source(value: &Value) -> Option<String> {
        match value {
            Value::Object(map) => {
                if let Some(raw) = map
                    .get("b64_json")
                    .and_then(|node| node.as_str())
                    .map(str::trim)
                    .filter(|raw| !raw.is_empty())
                {
                    return Some(format!("data:image/png;base64,{}", raw));
                }

                for key in ["url", "image_url", "imageUrl"] {
                    if let Some(url) = map
                        .get(key)
                        .and_then(|node| node.as_str())
                        .map(str::trim)
                        .filter(|raw| !raw.is_empty())
                    {
                        return Some(url.to_string());
                    }
                }

                for child in map.values() {
                    if let Some(source) = Self::extract_image_source(child) {
                        return Some(source);
                    }
                }
                None
            }
            Value::Array(items) => items.iter().find_map(Self::extract_image_source),
            _ => None,
        }
    }

    fn extract_error_message(value: &Value) -> String {
        let candidates = [
            value.pointer("/error/message"),
            value.pointer("/error"),
            value.pointer("/message"),
            value.pointer("/msg"),
            value.pointer("/data/error"),
            value.pointer("/data/message"),
            value.pointer("/data/msg"),
            value.pointer("/data/fail_reason"),
            value.pointer("/data/data/error"),
            value.pointer("/data/data/message"),
            value.pointer("/data/data/msg"),
        ];

        candidates
            .into_iter()
            .flatten()
            .find_map(|raw| raw.as_str())
            .map(|raw| raw.trim().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "zhenzhen task failed".to_string())
    }

    fn extract_task_status(value: &Value) -> Option<String> {
        let candidates = [
            value.pointer("/status"),
            value.pointer("/data/status"),
            value.pointer("/data/data/status"),
            value.pointer("/state"),
            value.pointer("/data/state"),
        ];

        candidates
            .into_iter()
            .flatten()
            .find_map(|raw| raw.as_str())
            .map(|raw| raw.trim().to_uppercase())
            .filter(|status| !status.is_empty())
    }

    async fn submit_images_request(
        &self,
        api_key: &str,
        request: &GenerateRequest,
        config: ResolvedModelConfig,
    ) -> Result<ProviderTaskSubmission, AIError> {
        let response = match config.images_mode {
            Some(ZhenzhenImagesMode::Generations) => {
                self.submit_images_generations(api_key, request, config).await?
            }
            Some(ZhenzhenImagesMode::Edits) => self.submit_images_edits(api_key, request, config).await?,
            None => {
                return Err(AIError::Provider(
                    "zhenzhen images request missing mode".to_string(),
                ))
            }
        };

        if let Some(task_id) = Self::extract_task_id(&response) {
            return Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
                task_id,
                metadata: None,
            }));
        }

        if let Some(source) = Self::extract_image_source(&response) {
            return Ok(ProviderTaskSubmission::Succeeded(source));
        }

        Err(AIError::Provider(format!(
            "zhenzhen response missing task_id and image data: {}",
            response
        )))
    }

    async fn poll_task_once(
        &self,
        api_key: &str,
        task_id: &str,
    ) -> Result<ProviderTaskPollResult, AIError> {
        let endpoint = format!("{}{}{}", BASE_URL, TASK_STATUS_PATH_PREFIX, task_id);
        let response = self
            .client
            .get(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .send()
            .await?;

        let status = response.status();
        let raw_response = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(AIError::Provider(format!(
                "zhenzhen task query failed {}: {}",
                status, raw_response
            )));
        }

        let body = serde_json::from_str::<Value>(&raw_response).map_err(|error| {
            AIError::Provider(format!(
                "zhenzhen task query invalid JSON response: {}; raw={}",
                error, raw_response
            ))
        })?;

        let status = Self::extract_task_status(&body).unwrap_or_else(|| "UNKNOWN".to_string());
        if matches!(status.as_str(), "IN_PROGRESS" | "PROCESSING" | "PENDING" | "QUEUED" | "RUNNING")
        {
            return Ok(ProviderTaskPollResult::Running);
        }

        if matches!(status.as_str(), "SUCCESS" | "SUCCEEDED" | "COMPLETED" | "DONE" | "FINISHED") {
            if let Some(source) = Self::extract_image_source(&body) {
                return Ok(ProviderTaskPollResult::Succeeded(source));
            }
            return Err(AIError::Provider(format!(
                "zhenzhen task succeeded but no image source found: {}",
                body
            )));
        }

        if matches!(status.as_str(), "FAILURE" | "FAILED" | "ERROR" | "CANCELLED") {
            return Ok(ProviderTaskPollResult::Failed(Self::extract_error_message(&body)));
        }

        if let Some(source) = Self::extract_image_source(&body) {
            return Ok(ProviderTaskPollResult::Succeeded(source));
        }

        Ok(ProviderTaskPollResult::Running)
    }
}

impl Default for ZhenzhenProvider {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait::async_trait]
impl AIProvider for ZhenzhenProvider {
    fn name(&self) -> &str {
        "zhenzhen"
    }

    fn supports_model(&self, model: &str) -> bool {
        Self::find_model_descriptor(model).is_some()
    }

    fn list_models(&self) -> Vec<String> {
        vec![
            "zhenzhen/gpt-image-2".to_string(),
            "zhenzhen/nano-banana-2".to_string(),
            "zhenzhen/nano-banana-pro".to_string(),
        ]
    }

    async fn set_api_key(&self, api_key: String) -> Result<(), AIError> {
        let mut key = self.api_key.write().await;
        *key = Some(api_key);
        Ok(())
    }

    fn supports_task_resume(&self) -> bool {
        true
    }

    async fn submit_task(&self, request: GenerateRequest) -> Result<ProviderTaskSubmission, AIError> {
        let api_key = self
            .api_key
            .read()
            .await
            .clone()
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))?;
        let config = Self::resolve_model_config(&request)?;

        self.submit_images_request(&api_key, &request, config).await
    }

    async fn poll_task(&self, handle: ProviderTaskHandle) -> Result<ProviderTaskPollResult, AIError> {
        let api_key = self
            .api_key
            .read()
            .await
            .clone()
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))?;
        self.poll_task_once(&api_key, handle.task_id.as_str()).await
    }

    async fn generate(&self, request: GenerateRequest) -> Result<String, AIError> {
        let submitted = self.submit_task(request).await?;
        let handle = match submitted {
            ProviderTaskSubmission::Succeeded(result) => return Ok(result),
            ProviderTaskSubmission::Queued(handle) => handle,
        };
        let api_key = self
            .api_key
            .read()
            .await
            .clone()
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))?;

        loop {
            match self.poll_task_once(&api_key, handle.task_id.as_str()).await? {
                ProviderTaskPollResult::Running => {
                    sleep(Duration::from_millis(POLL_INTERVAL_MS)).await;
                }
                ProviderTaskPollResult::Succeeded(source) => return Ok(source),
                ProviderTaskPollResult::Failed(message) => return Err(AIError::TaskFailed(message)),
            }
        }
    }
}
