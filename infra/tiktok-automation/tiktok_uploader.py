import time
import os
import re
import logging
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.common.keys import Keys
from selenium.common.exceptions import TimeoutException, NoSuchElementException
import undetected_chromedriver as uc
from config import Config

class TikTokUploader:
    UPLOAD_URL = "https://www.tiktok.com/upload"
    CONTENT_URL = "https://www.tiktok.com/tiktokstudio/content"
    PROCESSING_TIMEOUT = 300  # wait for the Post button to become active, seconds
    CONFIRM_TIMEOUT = 180     # wait for the new video to appear in the list, seconds

    # privacyLevel from the panel -> option text on the TikTok page (en, ru)
    PRIVACY_TEXTS = {
        'PUBLIC_TO_EVERYONE': ('Everyone', 'Все'),
        'MUTUAL_FOLLOW_FRIENDS': ('Friends', 'Друзья'),
        'FOLLOWER_OF_CREATOR': ('Followers', 'Подписчики'),
        'SELF_ONLY': ('Only you', 'Only me', 'Только вы', 'Только я'),
    }

    def __init__(self):
        self.driver = None
        self.wait = None
        self.cookies_file = os.path.join(Config.DATA_FOLDER, 'tiktok_cookies.json')
        
        # Ensure data folder exists
        os.makedirs(Config.DATA_FOLDER, exist_ok=True)
    
    def _setup_driver(self):
        """Setup Chrome driver with appropriate options"""
        try:
            options = uc.ChromeOptions()
            options.add_argument('--no-sandbox')
            options.add_argument('--disable-dev-shm-usage')
            options.add_argument('--disable-gpu')
            options.add_argument('--window-size=1920,1080')
            
            # For headless operation (uncomment if needed)
            # options.add_argument('--headless')
            
            self.driver = uc.Chrome(options=options)
            self.wait = WebDriverWait(self.driver, 20)
            
            logging.info("Chrome driver setup successful")
            return True
            
        except Exception as e:
            logging.error(f"Error setting up Chrome driver: {e}")
            return False
    
    def _login_to_tiktok(self) -> bool:
        """Login to TikTok"""
        try:
            self.driver.get("https://www.tiktok.com/login")
            time.sleep(3)
            
            # Try to load saved cookies first
            if self._load_cookies():
                self.driver.refresh()
                time.sleep(5)
                
                # Check if already logged in
                if self._is_logged_in():
                    logging.info("Already logged in using saved cookies")
                    return True
            
            # Manual login process
            logging.info("Attempting to login...")
            
            # Click on "Use phone / email / username"
            try:
                login_button = self.wait.until(
                    EC.element_to_be_clickable((By.XPATH, "//div[contains(text(), 'Use phone / email / username')]"))
                )
                login_button.click()
                time.sleep(2)
            except TimeoutException:
                logging.error("Could not find login button")
                return False
            
            # Enter username
            try:
                username_input = self.wait.until(
                    EC.presence_of_element_located((By.NAME, "username"))
                )
                username_input.clear()
                username_input.send_keys(Config.TIKTOK_USERNAME)
                time.sleep(1)
            except TimeoutException:
                logging.error("Could not find username input")
                return False
            
            # Enter password
            try:
                password_input = self.driver.find_element(By.XPATH, "//input[@type='password']")
                password_input.clear()
                password_input.send_keys(Config.TIKTOK_PASSWORD)
                time.sleep(1)
            except NoSuchElementException:
                logging.error("Could not find password input")
                return False
            
            # Click login button
            try:
                login_submit = self.driver.find_element(By.XPATH, "//button[@type='submit']")
                login_submit.click()
                time.sleep(5)
            except NoSuchElementException:
                logging.error("Could not find login submit button")
                return False
            
            # Wait for login to complete and save cookies
            if self._wait_for_login():
                self._save_cookies()
                logging.info("Login successful")
                return True
            else:
                logging.error("Login failed")
                return False
                
        except Exception as e:
            logging.error(f"Error during login: {e}")
            return False
    
    def _is_logged_in(self) -> bool:
        """Check if user is logged in"""
        try:
            # The Upload link alone is also shown to guests, so the session cookie is required
            has_session = any(c['name'] == 'sessionid' and c.get('value') for c in self.driver.get_cookies())
            if not has_session:
                return False
            
            login_buttons = self.driver.find_elements(By.XPATH, "//*[@data-e2e='top-login-button' or @data-e2e='nav-login-button']")
            upload_elements = self.driver.find_elements(By.XPATH, "//a[contains(@href, '/upload')]")
            profile_elements = self.driver.find_elements(By.XPATH, "//*[@data-e2e='profile-icon']")
            
            return not login_buttons and (len(upload_elements) > 0 or len(profile_elements) > 0)
        except:
            return False
    
    def _wait_for_login(self, timeout: int = 30) -> bool:
        """Wait for login to complete"""
        start_time = time.time()
        while time.time() - start_time < timeout:
            if self._is_logged_in():
                return True
            time.sleep(2)
        return False
    
    def _save_cookies(self):
        """Save cookies to file"""
        try:
            import json
            cookies = self.driver.get_cookies()
            with open(self.cookies_file, 'w') as f:
                json.dump(cookies, f)
            logging.info("Cookies saved")
        except Exception as e:
            logging.error(f"Error saving cookies: {e}")
    
    def _load_cookies(self) -> bool:
        """Load cookies from file"""
        try:
            import json
            if os.path.exists(self.cookies_file):
                with open(self.cookies_file, 'r') as f:
                    cookies = json.load(f)
                
                for cookie in cookies:
                    self.driver.add_cookie(cookie)
                
                logging.info("Cookies loaded")
                return True
        except Exception as e:
            logging.error(f"Error loading cookies: {e}")
        return False
    
    def _enter_caption(self, element, caption: str) -> bool:
        """Replace the editor text; insertText is used because send_keys rejects emoji"""
        element.click()
        element.send_keys(Keys.CONTROL, 'a')
        element.send_keys(Keys.BACKSPACE)
        self.driver.execute_cdp_cmd('Input.insertText', {'text': caption})
        time.sleep(2)
        
        def letters(text):
            return ''.join(ch for ch in text if ch.isalnum())
        
        return letters(element.text) == letters(caption)
    
    def _set_privacy(self, level: str) -> bool:
        """Choose who can watch the video and check that the choice was applied"""
        texts = self.PRIVACY_TEXTS.get(level)
        if not texts:
            return False
        
        box = self.wait.until(EC.element_to_be_clickable(
            (By.XPATH, "//*[@data-e2e='video_visibility_container']//*[self::button or @role='combobox']")
        ))
        if box.text.strip() not in texts:
            box.click()
            match = " or ".join(f"normalize-space(.)='{t}'" for t in texts)
            self.wait.until(EC.element_to_be_clickable((By.XPATH, f"//*[@role='option'][{match}]"))).click()
            time.sleep(1)
        return box.text.strip() in texts
    
    def _wait_post_button(self):
        """Wait until the video is processed and the Post button is active"""
        xpath = (
            "//button[@data-e2e='post_video_button' or normalize-space(.)='Post'"
            " or normalize-space(.)='Опубликовать']"
        )
        
        def active(driver):
            for button in driver.find_elements(By.XPATH, xpath):
                disabled = 'true' in (button.get_attribute('aria-disabled'), button.get_attribute('data-disabled'))
                if button.is_displayed() and button.is_enabled() and not disabled:
                    return button
            return False
        
        return WebDriverWait(self.driver, self.PROCESSING_TIMEOUT).until(active)
    
    def _find_new_video(self, started_at: float):
        """Find the video created after started_at; None if TikTok has not confirmed it"""
        deadline = time.time() + self.CONFIRM_TIMEOUT
        while time.time() < deadline:
            self.driver.get(self.CONTENT_URL)
            time.sleep(5)
            
            found = {}
            for link in self.driver.find_elements(By.XPATH, "//a[contains(@href, '/video/')]"):
                url = (link.get_attribute('href') or '').split('?')[0]
                match = re.search(r'/video/(\d+)$', url)
                # The upper 32 bits of a TikTok video ID are its creation time
                if match and (int(match.group(1)) >> 32) >= started_at - 60:
                    found[match.group(1)] = url
            
            if len(found) == 1:
                video_id, url = found.popitem()
                return {'externalId': video_id, 'url': url}
            if len(found) > 1:
                logging.error("Several new videos found, cannot tell which one is ours")
                return None
            time.sleep(5)
        return None
    
    def upload_video(self, video_path: str, caption: str, settings: dict = None):
        """
        Upload video to TikTok.
        Returns {'externalId', 'url'} when confirmed, False if Post was not clicked,
        None if Post was clicked but the new video was not found.
        """
        posted = False
        try:
            if not self.driver:
                if not self._setup_driver():
                    return False
            
            # The service has already checked the session, no login here
            if settings and (settings.get('brandOrganic') or settings.get('brandedContent')):
                logging.error("Ad disclosure is not supported by this uploader")
                return False
            
            # Navigate to upload page
            started_at = time.time()
            self.driver.get(self.UPLOAD_URL)
            time.sleep(3)
            if '/login' in self.driver.current_url:
                logging.error("TikTok asks to log in")
                return False
            
            # Upload video file
            try:
                file_input = self.wait.until(
                    EC.presence_of_element_located((By.XPATH, "//input[@type='file']"))
                )
                file_input.send_keys(os.path.abspath(video_path))
                logging.info("Video file uploaded")
                time.sleep(10)  # Wait for the editor to appear
            except TimeoutException:
                logging.error("Could not find file input")
                return False
            
            # Add caption
            try:
                caption_textarea = self.wait.until(
                    EC.element_to_be_clickable((By.XPATH, "//div[@contenteditable='true']"))
                )
                if not self._enter_caption(caption_textarea, caption):
                    logging.error("Caption was not entered correctly")
                    return False
                logging.info("Caption added")
            except TimeoutException:
                logging.error("Could not find caption textarea")
                return False
            
            # Set privacy; without settings the value on the TikTok page is kept
            if settings:
                try:
                    if not self._set_privacy(settings.get('privacyLevel')):
                        logging.error("Privacy was not applied")
                        return False
                    logging.info("Privacy set")
                except TimeoutException:
                    logging.error("Could not find privacy selector")
                    return False
                logging.warning("Comment, duet and stitch settings are not applied, TikTok defaults are used")
            
            # Click post button
            try:
                post_button = self._wait_post_button()
            except TimeoutException:
                logging.error("Post button did not become active")
                return False
            posted = True  # the click may work even if it raises
            post_button.click()
            logging.info("Post button clicked")
            time.sleep(5)
            
            # Only a new video in the list counts as success
            result = self._find_new_video(started_at)
            logging.info("Video confirmed" if result else "Video is not confirmed")
            return result
                
        except Exception as e:
            logging.error(f"Error uploading video: {e}")
            if posted:
                raise  # the service will report "unknown", not "failed"
            return False
    
    def close(self):
        """Close the browser"""
        if self.driver:
            self.driver.quit()
            logging.info("Browser closed")